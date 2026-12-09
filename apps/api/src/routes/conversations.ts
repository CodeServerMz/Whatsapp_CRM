import type { FastifyInstance } from "fastify";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  messages,
  users,
  whatsappSessions,
} from "@codezap/database";
import {
  conversationUpdateSchema,
  sendMessageSchema,
} from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";

export default async function conversationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      status?: string;
      q?: string;
      assignedUserId?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Number(query.limit ?? 50), 200);
    const offset = Number(query.offset ?? 0);

    const filters = [eq(conversations.tenantId, tenantId)];
    if (query.status) filters.push(eq(conversations.status, query.status));
    if (query.assignedUserId) {
      filters.push(eq(conversations.assignedUserId, query.assignedUserId));
    }
    if (query.q) {
      filters.push(
        or(
          ilike(contacts.name, `%${query.q}%`),
          ilike(contacts.phone, `%${query.q}%`),
          ilike(contacts.pushName, `%${query.q}%`),
          ilike(conversations.lastMessagePreview, `%${query.q}%`),
        )!,
      );
    }
    const where = and(...filters);

    const items = await db
      .select({
        id: conversations.id,
        status: conversations.status,
        aiEnabled: conversations.aiEnabled,
        unreadCount: conversations.unreadCount,
        lastMessageAt: conversations.lastMessageAt,
        lastMessagePreview: conversations.lastMessagePreview,
        assignedUserId: conversations.assignedUserId,
        createdAt: conversations.createdAt,
        contactId: contacts.id,
        contactName: contacts.name,
        contactPushName: contacts.pushName,
        contactPhone: contacts.phone,
        sessionId: whatsappSessions.id,
        sessionLabel: whatsappSessions.label,
        assignedName: users.name,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(
        whatsappSessions,
        eq(whatsappSessions.id, conversations.sessionId),
      )
      .leftJoin(
        users,
        and(
          eq(users.id, conversations.assignedUserId),
          eq(users.tenantId, tenantId),
        ),
      )
      .where(where)
      .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`))
      .limit(limit)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(where);

    return {
      items,
      total: count,
      page: Math.floor(offset / limit) + 1,
      pageSize: limit,
    };
  });

  app.get("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [conversation] = await db
      .select({
        conversation: conversations,
        contact: contacts,
        session: whatsappSessions,
        assignedName: users.name,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(
        whatsappSessions,
        eq(whatsappSessions.id, conversations.sessionId),
      )
      .leftJoin(
        users,
        and(
          eq(users.id, conversations.assignedUserId),
          eq(users.tenantId, tenantId),
        ),
      )
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);

    if (!conversation) throw notFound("Conversa");
    return conversation;
  });

  app.get("/:id/messages", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const query = request.query as { limit?: string };

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!conversation) throw notFound("Conversa");

    const limit = Math.min(Number(query.limit ?? 100), 300);
    const rows = await db
      .select({
        id: messages.id,
        direction: messages.direction,
        author: messages.author,
        authorUserId: messages.authorUserId,
        agentId: messages.agentId,
        body: messages.body,
        type: messages.type,
        mediaUrl: messages.mediaUrl,
        mediaMime: messages.mediaMime,
        mediaFilename: messages.mediaFilename,
        status: messages.status,
        aiMetadata: messages.aiMetadata,
        createdAt: messages.createdAt,
        sentAt: messages.sentAt,
        replyToMessageId: messages.replyToMessageId,
      })
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(desc(messages.createdAt))
      .limit(limit);

    return rows.reverse();
  });

  app.patch("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = conversationUpdateSchema.parse(request.body);

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    if (input.assignedUserId) {
      const [assignee] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, input.assignedUserId),
            eq(users.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!assignee) {
        throw new AppError("Utilizador inválido para este tenant", 400);
      }
    }

    const [updated] = await db
      .update(conversations)
      .set({
        status: input.status ?? existing.status,
        assignedUserId:
          input.assignedUserId !== undefined
            ? input.assignedUserId
            : existing.assignedUserId,
        aiEnabled: input.aiEnabled ?? existing.aiEnabled,
        botPausedUntil:
          input.botPausedUntil !== undefined
            ? input.botPausedUntil
            : existing.botPausedUntil,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  app.post("/:id/takeover", async (request) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    const [updated] = await db
      .update(conversations)
      .set({
        assignedUserId: auth.sub,
        aiEnabled: false,
        status: "open",
        botPausedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(auth.tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  app.post("/:id/resume-bot", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    const [updated] = await db
      .update(conversations)
      .set({
        aiEnabled: true,
        botPausedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  app.post("/:id/read", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .update(conversations)
      .set({ unreadCount: 0, updatedAt: new Date() })
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)));
    return { ok: true };
  });

  app.post("/:id/messages", async (request, reply) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };
    const input = sendMessageSchema.parse(request.body);

    const [row] = await db
      .select({
        conversation: conversations,
        contact: contacts,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)),
      )
      .limit(1);
    if (!row) throw notFound("Conversa");
    if (row.contact.optOut) {
      return reply.code(409).send({ error: "Contacto fez opt-out de mensagens" });
    }

    const [message] = await db
      .insert(messages)
      .values({
        tenantId: auth.tenantId,
        conversationId: id,
        direction: "outbound",
        author: "agent",
        authorUserId: auth.sub,
        body: input.body,
        type: "text",
        status: "queued",
        replyToMessageId: input.replyToId ?? null,
      })
      .returning();

    await db
      .update(conversations)
      .set({
        lastMessageAt: new Date(),
        lastMessagePreview: input.body.slice(0, 160),
        aiEnabled: false,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id));

    await enqueue(
      QUEUE_NAMES.outbound,
      { messageId: message.id },
      { jobId: `outbound-${message.id}` },
    );
    await publishEvent(auth.tenantId, "message.created", { message });

    return reply.code(201).send(message);
  });
}
