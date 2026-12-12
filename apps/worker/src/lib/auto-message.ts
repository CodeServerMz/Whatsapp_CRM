import {
  contacts,
  conversations,
  db,
  messages,
} from "@codezap/database";
import type { InferInsertModel } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { enqueue, QUEUE_NAMES } from "./queue.js";
import { publishEvent } from "./realtime.js";

type Contact = typeof contacts.$inferSelect;
type Conversation = typeof conversations.$inferSelect;
type Message = typeof messages.$inferSelect;

interface SendAutoMessageInput {
  tenantId: string;
  conversation: Conversation;
  contact: Contact;
  body: string;
  metadata?: Record<string, unknown>;
  /** Campos extra a atualizar na conversa (ex.: contador de follow-up). */
  conversationPatch?: Partial<InferInsertModel<typeof conversations>>;
}

/**
 * Cria uma mensagem automática (autor `bot`) e coloca-a na fila de envio,
 * mantendo a conversa e o tempo real atualizados. É usada por automações,
 * respostas fora de horas e follow-ups.
 */
export async function sendAutoMessage(
  input: SendAutoMessageInput,
): Promise<Message> {
  const [outbound] = await db
    .insert(messages)
    .values({
      tenantId: input.tenantId,
      conversationId: input.conversation.id,
      direction: "outbound",
      author: "bot",
      body: input.body,
      type: "text",
      status: "queued",
      aiMetadata: input.metadata ?? null,
    })
    .returning();

  const [updatedConversation] = await db
    .update(conversations)
    .set({
      lastMessagePreview: input.body.slice(0, 160),
      lastMessageAt: new Date(),
      unreadCount: 0,
      updatedAt: new Date(),
      ...input.conversationPatch,
    })
    .where(eq(conversations.id, input.conversation.id))
    .returning();

  await publishEvent(input.tenantId, "message.created", {
    message: outbound,
    conversation: updatedConversation,
    contact: input.contact,
  });
  await publishEvent(input.tenantId, "conversation.updated", {
    conversation: updatedConversation,
  });

  await enqueue(
    QUEUE_NAMES.outbound,
    { messageId: outbound.id },
    { jobId: `outbound-${outbound.id}` },
  );

  return outbound;
}
