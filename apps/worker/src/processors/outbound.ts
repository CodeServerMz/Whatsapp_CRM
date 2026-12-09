import {
  contacts,
  conversations,
  db,
  messages,
  whatsappSessions,
} from "@codezap/database";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { waha } from "../lib/waha.js";
import { publishEvent } from "../lib/realtime.js";

interface OutboundJob {
  messageId: string;
}

export interface ProcessOutboundOptions {
  /** Número da tentativa atual (1 = primeira). */
  attempt?: number;
  /** Total de tentativas configuradas no BullMQ. */
  maxAttempts?: number;
}

export async function processOutbound(
  job: OutboundJob,
  options: ProcessOutboundOptions = {},
): Promise<void> {
  const [row] = await db
    .select({
      message: messages,
      conversation: conversations,
      contact: contacts,
      session: whatsappSessions,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(
      whatsappSessions,
      eq(whatsappSessions.id, conversations.sessionId),
    )
    .where(eq(messages.id, job.messageId))
    .limit(1);

  if (!row) return;
  const { conversation, contact, session } = row;

  if (row.message.direction !== "outbound") return;

  // Reivindica a mensagem atomicamente. O lease evita envios concorrentes e
  // permite recuperar mensagens cujo worker anterior morreu a meio. Numa
  // retry do BullMQ sabemos que a tentativa anterior morreu, por isso o lease
  // antigo (desta mesma job) não nos pode bloquear.
  const isRetry = (options.attempt ?? 1) > 1;
  const leaseCutoff = new Date(Date.now() - outboundLeaseSeconds() * 1000);
  const [claimed] = await db
    .update(messages)
    .set({ processingAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(messages.id, job.messageId),
        eq(messages.status, "queued"),
        isRetry
          ? undefined
          : or(
              isNull(messages.processingAt),
              lt(messages.processingAt, leaseCutoff),
            ),
      ),
    )
    .returning();

  if (!claimed) {
    // Continua em fila mas o lease está activo: devolve ao BullMQ em vez de
    // a deixar presa para sempre.
    const [current] = await db
      .select({ status: messages.status })
      .from(messages)
      .where(eq(messages.id, job.messageId))
      .limit(1);
    if (current?.status === "queued") {
      throw new Error("Mensagem já em processamento; nova tentativa mais tarde");
    }
    return;
  }

  const message = claimed;

  if (contact.optOut) {
    await fail(message.id, message.aiMetadata, "Contacto fez opt-out");
    return;
  }

  try {
    if (message.author === "bot") {
      await waha
        .sendSeen(session.wahaSessionName, contact.wahaChatId)
        .catch(() => undefined);
      await waha
        .startTyping(session.wahaSessionName, contact.wahaChatId)
        .catch(() => undefined);
    }

    const response = await waha.sendText({
      session: session.wahaSessionName,
      chatId: contact.wahaChatId,
      text: message.body,
    });

    await waha
      .stopTyping(session.wahaSessionName, contact.wahaChatId)
      .catch(() => undefined);

    // Só promove queued -> sent. Se um ack da WAHA já tiver chegado primeiro
    // (sent/delivered/read) não regredimos o estado.
    const [updated] = await db
      .update(messages)
      .set({
        status: sql`CASE WHEN ${messages.status} = 'queued' THEN 'sent' ELSE ${messages.status} END`,
        wahaMessageId: response?.id ?? message.wahaMessageId,
        sentAt: new Date(),
        processingAt: null,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, message.id))
      .returning();

    const [updatedConversation] = await db
      .update(conversations)
      .set({
        lastMessagePreview: message.body.slice(0, 160),
        lastMessageAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversation.id))
      .returning();

    await publishEvent(message.tenantId, "message.updated", {
      message: updated,
    });
    await publishEvent(message.tenantId, "conversation.updated", {
      conversation: updatedConversation,
    });
  } catch (error) {
    const errorMessage = (error as Error).message;
    console.error("[outbound] Falha ao enviar mensagem:", errorMessage);

    const attempt = options.attempt ?? 1;
    const maxAttempts = options.maxAttempts ?? 1;
    if (attempt < maxAttempts) {
      // Libertamos o lease e relançamos para o BullMQ repetir com backoff.
      await releaseForRetry(message.id, message.aiMetadata, errorMessage);
      throw error;
    }

    await fail(message.id, message.aiMetadata, errorMessage);
  }
}

function outboundLeaseSeconds(): number {
  const raw = Number(process.env.OUTBOUND_LEASE_SECONDS ?? 120);
  return Number.isFinite(raw) ? Math.min(Math.max(raw, 30), 3600) : 120;
}

async function releaseForRetry(
  messageId: string,
  aiMetadata: Record<string, unknown> | null,
  error: string,
): Promise<void> {
  await db
    .update(messages)
    .set({
      processingAt: null,
      aiMetadata: { ...(aiMetadata ?? {}), lastSendError: error },
      updatedAt: new Date(),
    })
    .where(and(eq(messages.id, messageId), eq(messages.status, "queued")));
}

async function fail(
  messageId: string,
  aiMetadata: Record<string, unknown> | null,
  error: string,
) {
  const [updated] = await db
    .update(messages)
    .set({
      status: "failed",
      processingAt: null,
      aiMetadata: { ...(aiMetadata ?? {}), sendError: error },
      updatedAt: new Date(),
    })
    .where(and(eq(messages.id, messageId)))
    .returning();

  if (updated) {
    await publishEvent(updated.tenantId, "message.updated", {
      message: updated,
    });
  }
}
