import {
  contacts,
  conversations,
  db,
  messages,
  whatsappSessions,
} from "@codezap/database";
import type { MessageStatus, MessageType } from "@codezap/shared";
import type { WahaChat, WahaHistoryMessage } from "@codezap/waha";
import { and, desc, eq } from "drizzle-orm";
import { publishEvent } from "../lib/realtime.js";
import { waha } from "../lib/waha.js";

interface HistorySyncJob {
  sessionId: string;
  tenantId: string;
  chatsLimit?: number;
  messagesPerChat?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function processHistorySync(job: HistorySyncJob): Promise<void> {
  const [session] = await db
    .select()
    .from(whatsappSessions)
    .where(
      and(
        eq(whatsappSessions.id, job.sessionId),
        eq(whatsappSessions.tenantId, job.tenantId),
      ),
    )
    .limit(1);

  if (!session) {
    console.warn(`[history-sync] Sessão ${job.sessionId} não encontrada`);
    return;
  }

  const chatsLimit = clamp(
    job.chatsLimit ?? Number(process.env.WAHA_HISTORY_CHATS_LIMIT ?? 200),
    1,
    2000,
  );
  const messagesPerChat = clamp(
    job.messagesPerChat ??
      Number(process.env.WAHA_HISTORY_MESSAGES_PER_CHAT ?? 200),
    1,
    5000,
  );

  let chats: WahaChat[];
  try {
    chats = await waha.getChats(session.wahaSessionName, {
      limit: chatsLimit,
    });
  } catch (error) {
    console.error(
      `[history-sync] Falha ao listar chats de ${session.wahaSessionName} ` +
        `(o store do NOWEB está ativo?): ${(error as Error).message}`,
    );
    throw error;
  }

  let importedChats = 0;
  let importedMessages = 0;

  for (const chat of chats) {
    if (!chat?.id || !isDirectChat(chat.id)) continue;

    const chatId = normalizeChatId(chat.id);
    const phone = phoneFromChatId(chatId);
    // "0@s.whatsapp.net" é um chat interno da WAHA, não um contacto real.
    if (!phone || phone === "0") continue;
    const displayName = chat.name?.trim() || null;

    const [contact] = await db
      .insert(contacts)
      .values({
        tenantId: session.tenantId,
        wahaChatId: chatId,
        phone,
        pushName: displayName,
        lastSeenAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [contacts.tenantId, contacts.wahaChatId],
        set: {
          pushName: displayName ?? undefined,
          updatedAt: new Date(),
        },
      })
      .returning();
    if (!contact) continue;

    let chatMessages: WahaHistoryMessage[];
    try {
      chatMessages = await waha.getChatMessages(
        session.wahaSessionName,
        chat.id,
        { limit: messagesPerChat, downloadMedia: false },
      );
    } catch (error) {
      console.warn(
        `[history-sync] Falha ao ler mensagens de ${chat.id}: ${(error as Error).message}`,
      );
      continue;
    }

    chatMessages = chatMessages.filter(
      (message) => Boolean(message?.id) && isImportableMessage(message),
    );
    if (chatMessages.length === 0) continue;
    chatMessages.sort((a, b) => a.timestamp - b.timestamp);

    const latest = chatMessages[chatMessages.length - 1]!;
    const latestAt = new Date(latest.timestamp * 1000);
    const preview = (latest.body ?? "").slice(0, 160) || historyMediaLabel(latest);

    let [conversation] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.tenantId, session.tenantId),
          eq(conversations.contactId, contact.id),
          eq(conversations.sessionId, session.id),
        ),
      )
      .orderBy(desc(conversations.createdAt))
      .limit(1);

    if (!conversation) {
      const isRecent = Date.now() - latestAt.getTime() < DAY_MS;
      [conversation] = await db
        .insert(conversations)
        .values({
          tenantId: session.tenantId,
          contactId: contact.id,
          sessionId: session.id,
          status: isRecent ? "open" : "closed",
          lastMessageAt: latestAt,
          lastMessagePreview: preview,
          unreadCount: 0,
        })
        .onConflictDoUpdate({
          target: [
            conversations.tenantId,
            conversations.contactId,
            conversations.sessionId,
          ],
          set: { updatedAt: new Date() },
        })
        .returning();
    }
    if (!conversation) continue;

    const rows = chatMessages.map((message) => {
      const createdAt = new Date(message.timestamp * 1000);
      return {
        tenantId: session.tenantId,
        conversationId: conversation.id,
        wahaMessageId: message.id,
        direction: message.fromMe ? "outbound" : "inbound",
        author: message.fromMe ? "agent" : "contact",
        body: message.body ?? "",
        type: detectHistoryType(message),
        status: message.fromMe
          ? ackToStatus(message.ack, message.ackName)
          : "sent",
        rawPayload: {
          imported: true,
          fromMe: message.fromMe,
          ack: message.ack ?? null,
          ackName: message.ackName ?? null,
        },
        createdAt,
        updatedAt: createdAt,
        // Histórico não deve despoletar respostas automáticas.
        processedAt: new Date(),
      };
    });

    const inserted = await db
      .insert(messages)
      .values(rows)
      .onConflictDoNothing({
        target: [messages.tenantId, messages.wahaMessageId],
      })
      .returning({ id: messages.id });

    importedMessages += inserted.length;

    if (
      !conversation.lastMessageAt ||
      latestAt.getTime() > new Date(conversation.lastMessageAt).getTime()
    ) {
      await db
        .update(conversations)
        .set({
          lastMessageAt: latestAt,
          lastMessagePreview: preview,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversation.id));
    }

    importedChats += 1;
  }

  await publishEvent(session.tenantId, "history.synced", {
    sessionId: session.id,
    chats: importedChats,
    messages: importedMessages,
  });

  console.log(
    `[history-sync] ${session.wahaSessionName}: ${importedChats} chats, ` +
      `${importedMessages} mensagens novas`,
  );
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function normalizeChatId(id: string): string {
  return id.replace("@s.whatsapp.net", "@c.us");
}

function phoneFromChatId(chatId: string): string {
  return chatId.split("@")[0] || chatId;
}

function isDirectChat(id: string): boolean {
  if (!id.includes("@")) return true;
  const suffix = id.slice(id.lastIndexOf("@"));
  return ["@c.us", "@s.whatsapp.net", "@lid"].includes(suffix);
}

/**
 * Ignora mensagens de sistema/protocolo (reações, chaves de sessão, etc.) que
 * não têm texto nem mídia — não acrescentam nada ao histórico do CRM.
 */
function isImportableMessage(message: WahaHistoryMessage): boolean {
  if (message.body?.trim()) return true;
  if (message.hasMedia) return true;
  return detectHistoryType(message) === "location";
}

function detectHistoryType(message: WahaHistoryMessage): MessageType {
  const content = (message._data?.message ?? {}) as Record<string, unknown>;
  if (content.locationMessage || content.liveLocationMessage) return "location";
  if (!message.hasMedia) return message.body ? "text" : "unknown";
  if (content.imageMessage) return "image";
  if (content.audioMessage) return "audio";
  if (content.videoMessage) return "video";
  if (content.documentMessage) return "document";
  if (content.stickerMessage) return "sticker";
  return "document";
}

function historyMediaLabel(message: WahaHistoryMessage): string {
  switch (detectHistoryType(message)) {
    case "image":
      return "📷 Imagem";
    case "audio":
      return "🎤 Áudio";
    case "video":
      return "🎬 Vídeo";
    case "document":
      return "📎 Documento";
    case "sticker":
      return "🧩 Sticker";
    default:
      return "Mensagem";
  }
}

function ackToStatus(ack?: number, ackName?: string): MessageStatus {
  if (ackName === "ERROR" || ack === -1) return "failed";
  if (ackName === "READ" || ackName === "PLAYED" || ack === 3 || ack === 4)
    return "read";
  if (ackName === "DEVICE" || ack === 2) return "delivered";
  if (ackName === "SERVER" || ack === 1) return "sent";
  return "sent";
}
