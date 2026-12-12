import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  messages,
  webhookEvents,
  whatsappSessions,
} from "@codezap/database";
import type {
  MessageStatus,
  MessageType,
  WahaMessagePayload,
  WahaWebhookEvent,
} from "@codezap/shared";
import { verifyWahaWebhook } from "@codezap/waha";
import { env } from "../env.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export default async function webhookRoutes(app: FastifyInstance) {
  app.post("/waha", async (request, reply) => {
    const rawBody = request.rawBody ?? JSON.stringify(request.body ?? {});

    // Em produção recusamos sempre que não há segredo configurado. A validação
    // de env já impede o arranque, mas mantemos esta defesa em profundidade.
    if (env.isProduction && !env.wahaWebhookSecret) {
      app.log.error(
        "Webhook WAHA rejeitado: WAHA_WEBHOOK_SECRET não configurado",
      );
      return reply.code(503).send({ error: "Webhook não configurado" });
    }

    if (env.wahaWebhookSecret) {
      const signature = request.headers["x-webhook-hmac"] as string | undefined;
      if (!verifyWahaWebhook(rawBody, signature, env.wahaWebhookSecret)) {
        app.log.warn("Webhook WAHA com HMAC inválido");
        return reply.code(401).send({ error: "Assinatura inválida" });
      }
    } else {
      app.log.warn(
        "WAHA_WEBHOOK_SECRET não definido: webhooks aceites sem verificação (apenas fora de produção)",
      );
    }

    const event = request.body as WahaWebhookEvent;
    if (!event?.event || !event?.session) {
      return reply.code(400).send({ error: "Evento inválido" });
    }

    const eventId =
      event.id ??
      `${event.event}:${event.session}:${event.payload?.id ?? Date.now()}`;

    const [inserted] = await db
      .insert(webhookEvents)
      .values({
        eventId,
        wahaSessionName: event.session,
        eventType: event.event,
        payload: event as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing({ target: webhookEvents.eventId })
      .returning({ id: webhookEvents.id });

    let eventRowId: string;
    let retried = false;

    if (!inserted) {
      const [existing] = await db
        .select({
          id: webhookEvents.id,
          error: webhookEvents.error,
        })
        .from(webhookEvents)
        .where(eq(webhookEvents.eventId, eventId))
        .limit(1);

      // Já processado com sucesso: ignora duplicados.
      if (!existing) return reply.send({ ok: true, duplicate: true });
      if (!existing.error) return reply.send({ ok: true, duplicate: true });

      // O evento já tinha falhado: o retry da WAHA deve voltar a processá-lo.
      eventRowId = existing.id;
      retried = true;
      await db
        .update(webhookEvents)
        .set({ error: null, processedAt: null })
        .where(eq(webhookEvents.id, existing.id));
    } else {
      eventRowId = inserted.id;
    }

    const [session] = await db
      .select()
      .from(whatsappSessions)
      .where(eq(whatsappSessions.wahaSessionName, event.session))
      .limit(1);

    if (!session) {
      app.log.warn(`Evento WAHA para sessão desconhecida: ${event.session}`);
      await db
        .update(webhookEvents)
        .set({ error: "Sessão desconhecida", processedAt: null })
        .where(eq(webhookEvents.id, eventRowId));
      return reply.send({ ok: true, ignored: true, ...(retried ? { retried } : {}) });
    }

    try {
      switch (event.event) {
        case "session.status":
          await handleSessionStatus(session.id, session.tenantId, event);
          break;
        case "message":
        case "message.any":
          await handleInboundMessage(session, event);
          break;
        case "message.ack":
          await handleMessageAck(session.tenantId, event);
          break;
        default:
          break;
      }

      // Só marcamos como processado no fim, para que falhas parciais sejam recuperáveis.
      await db
        .update(webhookEvents)
        .set({
          tenantId: session.tenantId,
          processedAt: new Date(),
          error: null,
        })
        .where(eq(webhookEvents.id, eventRowId));

      return reply.send({ ok: true, ...(retried ? { retried } : {}) });
    } catch (error) {
      app.log.error({ err: error }, "Falha ao processar webhook WAHA");
      await db
        .update(webhookEvents)
        .set({
          tenantId: session.tenantId,
          error: (error as Error).message,
          processedAt: null,
        })
        .where(eq(webhookEvents.id, eventRowId));
      return reply.code(500).send({ error: "Falha ao processar evento" });
    }
  });

  // Replay manual de eventos que falharam (owner/admin).
  app.post(
    "/replay",
    { preHandler: [app.authenticate, app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const body = (request.body ?? {}) as { limit?: number };
      const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 200);

      const failed = await db
        .select()
        .from(webhookEvents)
        .where(
          and(
            eq(webhookEvents.tenantId, tenantId),
            sql`${webhookEvents.error} IS NOT NULL`,
          ),
        )
        .orderBy(desc(webhookEvents.createdAt))
        .limit(limit);

      let replayed = 0;
      for (const entry of failed) {
        if (!entry.wahaSessionName) continue;
        const [session] = await db
          .select()
          .from(whatsappSessions)
          .where(
            eq(whatsappSessions.wahaSessionName, entry.wahaSessionName),
          )
          .limit(1);
        if (!session) continue;

        const event = entry.payload as unknown as WahaWebhookEvent;
        try {
          switch (event.event) {
            case "session.status":
              await handleSessionStatus(session.id, session.tenantId, event);
              break;
            case "message":
            case "message.any":
              await handleInboundMessage(session, event);
              break;
            case "message.ack":
              await handleMessageAck(session.tenantId, event);
              break;
            default:
              break;
          }
          await db
            .update(webhookEvents)
            .set({ error: null, processedAt: new Date() })
            .where(eq(webhookEvents.id, entry.id));
          replayed += 1;
        } catch (error) {
          await db
            .update(webhookEvents)
            .set({ error: (error as Error).message })
            .where(eq(webhookEvents.id, entry.id));
        }
      }

      return { replayed, failed: failed.length };
    },
  );
}

async function handleSessionStatus(
  sessionId: string,
  tenantId: string,
  event: WahaWebhookEvent,
) {
  const payload = event.payload as {
    status?: string;
    name?: string;
    data?: unknown;
  };
  const status = payload.status ?? payload.name ?? "UNKNOWN";

  const [previous] = await db
    .select({ status: whatsappSessions.status })
    .from(whatsappSessions)
    .where(eq(whatsappSessions.id, sessionId))
    .limit(1);

  const [updated] = await db
    .update(whatsappSessions)
    .set({
      status,
      phoneNumber: event.me?.id?.split("@")[0] ?? undefined,
      pushName: event.me?.pushName ?? undefined,
      lastStatusAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(whatsappSessions.id, sessionId))
    .returning();

  await publishEvent(tenantId, "session.status", {
    session: updated,
    data: payload.data ?? null,
  });

  // Ao (re)ligar, importa o histórico uma vez. O dedupe por waha_message_id
  // torna a importação idempotente em ligações seguintes.
  const historySyncEnabled = process.env.WAHA_HISTORY_SYNC !== "false";
  if (historySyncEnabled && status === "WORKING" && previous?.status !== "WORKING") {
    await enqueue(
      QUEUE_NAMES.historySync,
      { sessionId, tenantId },
      // jobId único: o BullMQ mantém jobs concluídos durante algum tempo, pelo
      // que um id fixo impediria novas importações em religações futuras.
      { jobId: `history-${sessionId}-auto-${Date.now()}` },
    );
  }
}

async function handleInboundMessage(
  session: typeof whatsappSessions.$inferSelect,
  event: WahaWebhookEvent,
) {
  const payload = event.payload as unknown as WahaMessagePayload;
  if (payload.fromMe) return;
  if (!payload.from || payload.from.endsWith("@g.us")) return;
  if (payload.from === "status@broadcast") return;

  const tenantId = session.tenantId;

  const [alreadyStored] = await db
    .select({ id: messages.id, processedAt: messages.processedAt })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.wahaMessageId, payload.id),
      ),
    )
    .limit(1);
  if (alreadyStored) {
    // Se a mensagem foi guardada mas o job nunca foi processado (ex.: falha
    // de Redis entre o insert e o enqueue), reenfileira no retry do webhook.
    if (!alreadyStored.processedAt) {
      await enqueue(
        QUEUE_NAMES.inbound,
        { messageId: alreadyStored.id },
        { jobId: `inbound-${alreadyStored.id}` },
      );
    }
    return;
  }

  const remoteJidAlt = payload._data?.key?.remoteJidAlt;
  const normalizedAlt =
    typeof remoteJidAlt === "string" &&
    (remoteJidAlt.endsWith("@s.whatsapp.net") || remoteJidAlt.endsWith("@c.us"))
      ? remoteJidAlt.replace("@s.whatsapp.net", "@c.us")
      : null;
  const chatId = normalizedAlt ?? payload.from;
  const phone = chatId.split("@")[0];
  const pushName =
    payload._data?.notifyName ?? payload._data?.pushName ?? null;

  const [contact] = await db
    .insert(contacts)
    .values({
      tenantId,
      wahaChatId: chatId,
      phone,
      pushName,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [contacts.tenantId, contacts.wahaChatId],
      set: {
        pushName: pushName ?? undefined,
        lastSeenAt: new Date(),
        updatedAt: new Date(),
      },
    })
    .returning();

  // Upsert atómico: com o índice único (tenant, contacto, sessão) evitamos
  // conversas duplicadas quando chegam webhooks concorrentes do mesmo chat.
  const preview = (payload.body ?? "").slice(0, 160) || mediaLabel(payload);
  const receivedAt = new Date();
  const [conversation] = await db
    .insert(conversations)
    .values({
      tenantId,
      contactId: contact.id,
      sessionId: session.id,
      status: "open",
      lastMessageAt: receivedAt,
      lastMessagePreview: preview,
      unreadCount: 1,
    })
    .onConflictDoUpdate({
      target: [
        conversations.tenantId,
        conversations.contactId,
        conversations.sessionId,
      ],
      set: {
        lastMessageAt: receivedAt,
        lastMessagePreview: preview,
        unreadCount: sql`${conversations.unreadCount} + 1`,
        status: sql`CASE WHEN ${conversations.status} = 'closed' THEN 'open' ELSE ${conversations.status} END`,
        // O cliente voltou a falar: reinicia o ciclo de follow-up automático.
        followUpCount: 0,
        followUpSentAt: null,
        updatedAt: receivedAt,
      },
    })
    .returning();

  const createdAt = payload.timestamp
    ? new Date(payload.timestamp * 1000)
    : new Date();

  const [message] = await db
    .insert(messages)
    .values({
      tenantId,
      conversationId: conversation.id,
      wahaMessageId: payload.id,
      direction: "inbound",
      author: "contact",
      body: payload.body ?? "",
      type: detectMessageType(payload),
      mediaMime: payload.media?.mimetype ?? null,
      mediaFilename: payload.media?.filename ?? null,
      status: "sent",
      rawPayload: {
        media: payload.media ?? null,
        participant: payload.participant ?? null,
        ack: payload.ack ?? null,
      },
      createdAt,
      updatedAt: createdAt,
    })
    .onConflictDoNothing({
      target: [messages.tenantId, messages.wahaMessageId],
    })
    .returning();

  if (!message) return;

  await publishEvent(tenantId, "message.created", {
    message,
    conversation,
    contact,
  });

  await enqueue(
    QUEUE_NAMES.inbound,
    { messageId: message.id },
    { jobId: `inbound-${message.id}`, delayMs: inboundDebounceMs() },
  );
}

// Janela de "debounce" para agrupar mensagens seguidas do mesmo cliente.
function inboundDebounceMs(): number {
  const raw = Number(process.env.INBOUND_DEBOUNCE_MS ?? 4000);
  return Number.isFinite(raw) && raw >= 0 ? raw : 4000;
}

async function handleMessageAck(tenantId: string, event: WahaWebhookEvent) {
  const payload = event.payload as {
    id?: string;
    ack?: number;
    ackName?: string;
  };
  if (!payload.id) return;

  const status = ackToStatus(payload.ack, payload.ackName);
  const [updated] = await db
    .update(messages)
    .set({ status, updatedAt: new Date() })
    .where(
      and(eq(messages.wahaMessageId, payload.id), eq(messages.tenantId, tenantId)),
    )
    .returning();

  if (updated) {
    await publishEvent(tenantId, "message.updated", { message: updated });
  }
}

function ackToStatus(ack?: number, ackName?: string): MessageStatus {
  if (ackName === "ERROR" || ack === -1) return "failed";
  if (ackName === "READ" || ackName === "PLAYED" || ack === 3 || ack === 4)
    return "read";
  if (ackName === "DEVICE" || ack === 2) return "delivered";
  if (ackName === "SERVER" || ack === 1) return "sent";
  return "pending";
}

function detectMessageType(payload: WahaMessagePayload): MessageType {
  if (!payload.hasMedia) return payload.body ? "text" : "unknown";
  const mime = payload.media?.mimetype ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (mime.includes("sticker") || mime === "image/webp") return "sticker";
  if (mime) return "document";
  return "unknown";
}

function mediaLabel(payload: WahaMessagePayload): string {
  const mime = payload.media?.mimetype ?? "";
  if (mime.startsWith("image/")) return "📷 Imagem";
  if (mime.startsWith("audio/")) return "🎤 Áudio";
  if (mime.startsWith("video/")) return "🎬 Vídeo";
  if (mime) return "📎 Ficheiro";
  return "Mensagem";
}
