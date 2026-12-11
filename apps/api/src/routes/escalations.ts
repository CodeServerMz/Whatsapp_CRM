import type { FastifyInstance } from "fastify";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  escalationRequests,
  users,
} from "@codezap/database";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";
import { recordAudit } from "../lib/audit.js";

const OPEN_STATUSES = ["pending", "notified"] as const;

export default async function escalationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      status?: string;
      q?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Number(query.limit ?? 100), 200);
    const offset = Math.max(Number(query.offset ?? 0), 0);

    const filters = [eq(escalationRequests.tenantId, tenantId)];

    switch (query.status) {
      case "open":
        filters.push(
          inArray(escalationRequests.status, [...OPEN_STATUSES]),
        );
        break;
      case "failed":
        filters.push(
          inArray(escalationRequests.status, ["failed", "skipped"]),
        );
        break;
      case "answered":
      case "cancelled":
        filters.push(eq(escalationRequests.status, query.status));
        break;
      default:
        break;
    }

    if (query.q?.trim()) {
      const term = `%${query.q.trim()}%`;
      filters.push(
        or(
          ilike(contacts.name, term),
          ilike(contacts.pushName, term),
          ilike(contacts.phone, term),
          ilike(escalationRequests.question, term),
        )!,
      );
    }

    const where = and(...filters);

    const [items, [totals]] = await Promise.all([
      db
        .select({
          id: escalationRequests.id,
          conversationId: escalationRequests.conversationId,
          messageId: escalationRequests.messageId,
          channel: escalationRequests.channel,
          status: escalationRequests.status,
          reason: escalationRequests.reason,
          question: escalationRequests.question,
          context: escalationRequests.context,
          answer: escalationRequests.answer,
          error: escalationRequests.error,
          notifiedAt: escalationRequests.notifiedAt,
          remindedAt: escalationRequests.remindedAt,
          escalatedAt: escalationRequests.escalatedAt,
          answeredAt: escalationRequests.answeredAt,
          createdAt: escalationRequests.createdAt,
          updatedAt: escalationRequests.updatedAt,
          metadata: escalationRequests.metadata,
          assignedUserId: escalationRequests.assignedUserId,
          assignedName: users.name,
          conversationStatus: conversations.status,
          aiEnabled: conversations.aiEnabled,
          contactId: contacts.id,
          contactName: contacts.name,
          contactPushName: contacts.pushName,
          contactPhone: contacts.phone,
        })
        .from(escalationRequests)
        .innerJoin(
          conversations,
          eq(conversations.id, escalationRequests.conversationId),
        )
        .innerJoin(contacts, eq(contacts.id, conversations.contactId))
        .leftJoin(users, eq(users.id, escalationRequests.assignedUserId))
        .where(where)
        .orderBy(desc(escalationRequests.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({
          open: sql<number>`count(*) filter (where ${escalationRequests.status} in ('pending', 'notified'))::int`,
          answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
          failed: sql<number>`count(*) filter (where ${escalationRequests.status} in ('failed', 'skipped'))::int`,
          cancelled: sql<number>`count(*) filter (where ${escalationRequests.status} = 'cancelled')::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(escalationRequests)
        .where(eq(escalationRequests.tenantId, tenantId)),
    ]);

    return {
      items,
      total: items.length,
      counts: totals ?? {
        open: 0,
        answered: 0,
        failed: 0,
        cancelled: 0,
        total: 0,
      },
    };
  });

  app.post("/:id/resend", async (request) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };

    const [escalation] = await db
      .select()
      .from(escalationRequests)
      .where(
        and(
          eq(escalationRequests.id, id),
          eq(escalationRequests.tenantId, auth.tenantId),
        ),
      )
      .limit(1);
    if (!escalation) throw notFound("Escalação");

    if (
      escalation.status === "answered" ||
      escalation.status === "cancelled"
    ) {
      throw new AppError(
        "Esta escalação já foi resolvida e não pode ser reenviada",
        409,
      );
    }

    const [updated] = await db
      .update(escalationRequests)
      .set({ status: "pending", error: null, updatedAt: new Date() })
      .where(eq(escalationRequests.id, id))
      .returning();

    await enqueue(
      QUEUE_NAMES.escalationNotify,
      {
        tenantId: auth.tenantId,
        conversationId: escalation.conversationId,
        reason: escalation.reason ?? "manual",
        question: escalation.question,
        messageId: escalation.messageId ?? undefined,
        escalationId: escalation.id,
        force: true,
      },
      { jobId: `escalation-${escalation.id}-resend-${Date.now()}` },
    );

    await publishEvent(auth.tenantId, "escalation.updated", { escalation: updated });
    await recordAudit(request, {
      tenantId: auth.tenantId,
      userId: auth.sub,
      action: "POST /escalations/:id/resend",
      entity: "escalation_request",
      entityId: escalation.id,
      metadata: { conversationId: escalation.conversationId },
    });

    return updated;
  });

  app.post("/:id/cancel", async (request) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };

    const [escalation] = await db
      .select()
      .from(escalationRequests)
      .where(
        and(
          eq(escalationRequests.id, id),
          eq(escalationRequests.tenantId, auth.tenantId),
        ),
      )
      .limit(1);
    if (!escalation) throw notFound("Escalação");

    if (escalation.status === "answered") {
      throw new AppError("Esta escalação já foi respondida", 409);
    }

    const [updated] = await db
      .update(escalationRequests)
      .set({
        status: "cancelled",
        error: null,
        metadata: {
          ...(escalation.metadata ?? {}),
          cancelledBy: auth.sub,
          cancelledAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(escalationRequests.id, id))
      .returning();

    await publishEvent(auth.tenantId, "escalation.updated", { escalation: updated });
    await recordAudit(request, {
      tenantId: auth.tenantId,
      userId: auth.sub,
      action: "POST /escalations/:id/cancel",
      entity: "escalation_request",
      entityId: escalation.id,
      metadata: { conversationId: escalation.conversationId },
    });

    return updated;
  });

  app.post("/:id/claim", async (request) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };

    const [escalation] = await db
      .select()
      .from(escalationRequests)
      .where(
        and(
          eq(escalationRequests.id, id),
          eq(escalationRequests.tenantId, auth.tenantId),
        ),
      )
      .limit(1);
    if (!escalation) throw notFound("Escalação");

    const [conversation] = await db
      .update(conversations)
      .set({
        assignedUserId: auth.sub,
        aiEnabled: false,
        status: "open",
        botPausedUntil: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, escalation.conversationId),
          eq(conversations.tenantId, auth.tenantId),
        ),
      )
      .returning();
    if (!conversation) throw notFound("Conversa");

    const [updated] = await db
      .update(escalationRequests)
      .set({
        assignedUserId: auth.sub,
        metadata: {
          ...(escalation.metadata ?? {}),
          claimedBy: auth.sub,
          claimedAt: new Date().toISOString(),
          // Pausa o SLA: o pedido já tem um responsável a tratar do assunto.
          slaPausedAt: new Date().toISOString(),
          slaPausedBy: auth.sub,
        },
        updatedAt: new Date(),
      })
      .where(eq(escalationRequests.id, id))
      .returning();

    await publishEvent(auth.tenantId, "conversation.updated", { conversation });
    await publishEvent(auth.tenantId, "escalation.updated", { escalation: updated });
    await recordAudit(request, {
      tenantId: auth.tenantId,
      userId: auth.sub,
      action: "POST /escalations/:id/claim",
      entity: "escalation_request",
      entityId: escalation.id,
      metadata: { conversationId: escalation.conversationId },
    });

    return { escalation: updated, conversation };
  });
}
