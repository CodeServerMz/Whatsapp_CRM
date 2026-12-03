import {
  contacts,
  conversations,
  db,
  messages,
  whatsappSessions,
} from "@codezap/database";
import { and, eq } from "drizzle-orm";
import { waha } from "../lib/waha.js";
import { publishEvent } from "../lib/realtime.js";

interface OutboundJob {
  messageId: string;
}

export async function processOutbound(job: OutboundJob): Promise<void> {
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
  const { message, conversation, contact, session } = row;

  if (message.direction !== "outbound") return;
  if (message.status !== "queued") return;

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

    const [updated] = await db
      .update(messages)
      .set({
        status: "sent",
        wahaMessageId: response?.id ?? message.wahaMessageId,
        sentAt: new Date(),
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
    await fail(message.id, message.aiMetadata, errorMessage);
  }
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
