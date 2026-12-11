import type { FastifyInstance } from "fastify";
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  escalationRequests,
  tenants,
  users,
} from "@codezap/database";
import { OPEN_ESCALATION_STATUSES } from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";
import { recordAudit } from "../lib/audit.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function escalationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      status?: string;
      q?: string;
      assignedUserId?: string;
      from?: string;
      to?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    const offset = Math.max(Number(query.offset ?? 0), 0);

    const filters = [eq(escalationRequests.tenantId, tenantId)];

    // Filtro por responsável; "none" mostra os pedidos sem responsável.
    const assignedUserId = query.assignedUserId?.trim();
    if (assignedUserId === "none") {
      filters.push(isNull(escalationRequests.assignedUserId));
    } else if (assignedUserId) {
      if (!UUID_RE.test(assignedUserId)) {
        throw new AppError("Responsável inválido", 400);
      }
      filters.push(eq(escalationRequests.assignedUserId, assignedUserId));
    }

    // Filtro por período de criação.
    const from = parseBoundary(query.from, false);
    const to = parseBoundary(query.to, true);
    if (from && to && from.getTime() > to.getTime()) {
      throw new AppError("Período inválido: a data inicial é posterior à final", 400);
    }
    if (from) filters.push(gte(escalationRequests.createdAt, from));
    if (to) filters.push(lte(escalationRequests.createdAt, to));

    switch (query.status) {
      case "open":
        filters.push(
          inArray(escalationRequests.status, [...OPEN_ESCALATION_STATUSES]),
        );
        break;
      case "failed":
        filters.push(
          inArray(escalationRequests.status, ["failed", "skipped"]),
        );
        break;
      case "answered":
      case "cancelled":
      case "unanswered":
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

    const [items, [totals], [filtered]] = await Promise.all([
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
          open: sql<number>`count(*) filter (where ${escalationRequests.status} in ('pending', 'notified', 'unanswered'))::int`,
          answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
          unanswered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'unanswered')::int`,
          failed: sql<number>`count(*) filter (where ${escalationRequests.status} in ('failed', 'skipped'))::int`,
          cancelled: sql<number>`count(*) filter (where ${escalationRequests.status} = 'cancelled')::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(escalationRequests)
        .where(eq(escalationRequests.tenantId, tenantId)),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(escalationRequests)
        .innerJoin(
          conversations,
          eq(conversations.id, escalationRequests.conversationId),
        )
        .innerJoin(contacts, eq(contacts.id, conversations.contactId))
        .where(where),
    ]);

    return {
      items,
      total: filtered?.total ?? 0,
      counts: totals ?? {
        open: 0,
        answered: 0,
        unanswered: 0,
        failed: 0,
        cancelled: 0,
        total: 0,
      },
    };
  });

  // Resumo leve para o badge da navegação e alertas in-app.
  app.get("/summary", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const [row] = await db
      .select({
        open: sql<number>`count(*) filter (where ${escalationRequests.status} in ('pending', 'notified', 'unanswered'))::int`,
        pending: sql<number>`count(*) filter (where ${escalationRequests.status} = 'pending')::int`,
        notified: sql<number>`count(*) filter (where ${escalationRequests.status} = 'notified')::int`,
        unanswered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'unanswered')::int`,
        answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
        failed: sql<number>`count(*) filter (where ${escalationRequests.status} in ('failed', 'skipped'))::int`,
        cancelled: sql<number>`count(*) filter (where ${escalationRequests.status} = 'cancelled')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(escalationRequests)
      .where(eq(escalationRequests.tenantId, tenantId));

    return (
      row ?? {
        open: 0,
        pending: 0,
        notified: 0,
        unanswered: 0,
        answered: 0,
        failed: 0,
        cancelled: 0,
        total: 0,
      }
    );
  });

  // Métricas de SLA para o período pedido (por omissão, últimos 30 dias).
  app.get("/metrics", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as { from?: string; to?: string };

    const to = parseBoundary(query.to, true) ?? new Date();
    const from =
      parseBoundary(query.from, false) ??
      new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (from.getTime() > to.getTime()) {
      throw new AppError("Período inválido: a data inicial é posterior à final", 400);
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    const settings = (tenant?.settings ?? {}) as {
      escalationSlaEnabled?: boolean;
      escalationSlaMinutes?: number;
    };
    const slaMinutes = clampMinutes(settings.escalationSlaMinutes, 30, 1440);

    const period = and(
      eq(escalationRequests.tenantId, tenantId),
      gte(escalationRequests.createdAt, from),
      lte(escalationRequests.createdAt, to),
    );

    // Minutos entre a notificação (ou criação) e a resposta humana.
    const responseMinutes = sql`extract(epoch from (${escalationRequests.answeredAt} - coalesce(${escalationRequests.notifiedAt}, ${escalationRequests.createdAt}))) / 60`;
    const answeredFilter = sql`${escalationRequests.status} = 'answered' and ${escalationRequests.answeredAt} is not null`;

    const [[totals], [response], byResponsible, byChannel] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          open: sql<number>`count(*) filter (where ${escalationRequests.status} in ('pending', 'notified', 'unanswered'))::int`,
          answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
          unanswered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'unanswered')::int`,
          failed: sql<number>`count(*) filter (where ${escalationRequests.status} in ('failed', 'skipped'))::int`,
          cancelled: sql<number>`count(*) filter (where ${escalationRequests.status} = 'cancelled')::int`,
        })
        .from(escalationRequests)
        .where(period),
      db
        .select({
          answered: sql<number>`count(*) filter (where ${answeredFilter})::int`,
          avgMinutes: sql<number | null>`round(avg(${responseMinutes}) filter (where ${answeredFilter}))::int`,
          medianMinutes: sql<number | null>`round(percentile_cont(0.5) within group (order by ${responseMinutes}) filter (where ${answeredFilter}))::int`,
          withinSla: sql<number>`count(*) filter (where ${answeredFilter} and ${responseMinutes} <= coalesce(nullif(${escalationRequests.metadata}->>'slaTargetMinutes', '')::numeric, ${slaMinutes}))::int`,
        })
        .from(escalationRequests)
        .where(period),
      db
        .select({
          userId: escalationRequests.assignedUserId,
          name: users.name,
          total: sql<number>`count(*)::int`,
          answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
          unanswered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'unanswered')::int`,
          avgMinutes: sql<number | null>`round(avg(${responseMinutes}) filter (where ${answeredFilter}))::int`,
        })
        .from(escalationRequests)
        .leftJoin(users, eq(users.id, escalationRequests.assignedUserId))
        .where(period)
        .groupBy(escalationRequests.assignedUserId, users.name)
        .orderBy(desc(sql`count(*)`)),
      db
        .select({
          channel: escalationRequests.channel,
          total: sql<number>`count(*)::int`,
          answered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'answered')::int`,
          unanswered: sql<number>`count(*) filter (where ${escalationRequests.status} = 'unanswered')::int`,
          avgMinutes: sql<number | null>`round(avg(${responseMinutes}) filter (where ${answeredFilter}))::int`,
        })
        .from(escalationRequests)
        .where(period)
        .groupBy(escalationRequests.channel)
        .orderBy(desc(sql`count(*)`)),
    ]);

    const answered = response?.answered ?? 0;
    const withinSla = response?.withinSla ?? 0;

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      slaEnabled: settings.escalationSlaEnabled === true,
      slaMinutes,
      totals: totals ?? {
        total: 0,
        open: 0,
        answered: 0,
        unanswered: 0,
        failed: 0,
        cancelled: 0,
      },
      response: {
        answered,
        avgMinutes: response?.avgMinutes ?? null,
        medianMinutes: response?.medianMinutes ?? null,
        withinSla,
        withinSlaPct:
          answered > 0 ? Math.round((withinSla / answered) * 100) : null,
      },
      byResponsible,
      byChannel,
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

    if (escalation.status === "answered") {
      throw new AppError("Esta escalação já foi respondida", 409);
    }
    if (escalation.status === "cancelled") {
      throw new AppError("Esta escalação foi cancelada", 409);
    }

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

function parseBoundary(value: string | undefined, endOfDay: boolean): Date | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
    : raw;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function clampMinutes(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.round(parsed), 1), max);
}
