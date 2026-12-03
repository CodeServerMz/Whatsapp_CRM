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

    if (env.wahaWebhookSecret) {
      const signature = request.headers["x-webhook-hmac"] as string | undefined;
      if (!verifyWahaWebhook(rawBody, signature, env.wahaWebhookSecret)) {
        app.log.warn("Webhook WAHA com HMAC inválido");
        return reply.code(401).send({ error: "Assinatura inválida" });
      }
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

    if (!inserted) {
      return reply.send({ ok: true, duplicate: true });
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
        .set({ processedAt: new Date(), error: "Sessão desconhecida" })
        .where(eq(webhookEvents.id, inserted.id));
      return reply.send({ ok: true, ignored: true });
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

      await db
        .update(webhookEvents)
        .set({
          tenantId: session.tenantId,
          processedAt: new Date(),
        })
        .where(eq(webhookEvents.id, inserted.id));

      return reply.send({ ok: true });
    } catch (error) {
      app.log.error({ err: error }, "Falha ao processar webhook WAHA");
      await db
        .update(webhookEvents)
        .set({
          tenantId: session.tenantId,
          error: (error as Error).message,
          processedAt: new Date(),
        })
        .where(eq(webhookEvents.id, inserted.id));
      return reply.code(500).send({ error: "Falha ao processar evento" });
    }
  });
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
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.wahaMessageId, payload.id),
      ),
    )
    .limit(1);
  if (alreadyStored) return;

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

  const [existingConversation] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.tenantId, tenantId),
        eq(conversations.contactId, contact.id),
        eq(conversations.sessionId, session.id),
      ),
    )
    .orderBy(desc(conversations.createdAt))
    .limit(1);

  const preview = (payload.body ?? "").slice(0, 160) || mediaLabel(payload);
  let conversation = existingConversation;

  if (conversation) {
    const [updated] = await db
      .update(conversations)
      .set({
        lastMessageAt: new Date(),
        lastMessagePreview: preview,
        unreadCount: sql`${conversations.unreadCount} + 1`,
        status: conversation.status === "closed" ? "open" : conversation.status,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversation.id))
      .returning();
    conversation = updated;
  } else {
    const [created] = await db
      .insert(conversations)
      .values({
        tenantId,
        contactId: contact.id,
        sessionId: session.id,
        status: "open",
        lastMessageAt: new Date(),
        lastMessagePreview: preview,
        unreadCount: 1,
      })
      .returning();
    conversation = created;
  }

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
    .onConflictDoNothing({ target: messages.wahaMessageId })
    .returning();

  if (!message) return;

  await publishEvent(tenantId, "message.created", {
    message,
    conversation,
    contact,
  });

  await enqueue(QUEUE_NAMES.inbound, { messageId: message.id });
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
