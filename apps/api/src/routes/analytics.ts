import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { conversations, db, feedback, messages } from "@codezap/database";

export default async function analyticsRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/overview", async (request) => {
    const tenantId = request.authUser!.tenantId;

    const [conversationStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        open: sql<number>`count(*) filter (where ${conversations.status} = 'open')::int`,
        pending: sql<number>`count(*) filter (where ${conversations.status} = 'pending')::int`,
        closed: sql<number>`count(*) filter (where ${conversations.status} = 'closed')::int`,
      })
      .from(conversations)
      .where(eq(conversations.tenantId, tenantId));

    const [messageStats] = await db
      .select({
        inbound: sql<number>`count(*) filter (where ${messages.direction} = 'inbound')::int`,
        outbound: sql<number>`count(*) filter (where ${messages.direction} = 'outbound')::int`,
        bot: sql<number>`count(*) filter (where ${messages.author} = 'bot')::int`,
        agent: sql<number>`count(*) filter (where ${messages.author} = 'agent')::int`,
      })
      .from(messages)
      .where(eq(messages.tenantId, tenantId));

    const [feedbackStats] = await db
      .select({
        good: sql<number>`count(*) filter (where ${feedback.rating} = 'good')::int`,
        bad: sql<number>`count(*) filter (where ${feedback.rating} = 'bad')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(feedback)
      .where(eq(feedback.tenantId, tenantId));

    const responseResult = await db.execute(sql`
      SELECT COALESCE(AVG(extract(epoch from (out.created_at - inbound.created_at))), 0)::float AS avg_seconds
      FROM messages out
      JOIN LATERAL (
        SELECT created_at FROM messages m2
        WHERE m2.conversation_id = out.conversation_id
          AND m2.direction = 'inbound'
          AND m2.created_at <= out.created_at
        ORDER BY m2.created_at DESC
        LIMIT 1
      ) inbound ON true
      WHERE out.tenant_id = ${tenantId}
        AND out.direction = 'outbound'
        AND out.author IN ('bot', 'agent')
        AND out.status NOT IN ('draft', 'failed')
    `);
    const responseRows = Array.isArray(responseResult)
      ? (responseResult as Record<string, unknown>[])
      : ((responseResult as any).rows ?? []);
    const avgSeconds = Number(responseRows[0]?.avg_seconds ?? 0);

    const handoffRate =
      conversationStats.total > 0
        ? conversationStats.pending / conversationStats.total
        : 0;

    return {
      conversations: conversationStats,
      messages: messageStats,
      feedback: {
        ...feedbackStats,
        score:
          feedbackStats.total > 0 ? feedbackStats.good / feedbackStats.total : 0,
      },
      handoffRate,
      avgResponseSeconds: avgSeconds,
    };
  });

  app.get("/timeseries", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const result = await db.execute(sql`
      SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
             count(*) filter (where direction = 'inbound')::int AS inbound,
             count(*) filter (where direction = 'outbound')::int AS outbound
      FROM messages
      WHERE tenant_id = ${tenantId}
        AND created_at >= now() - interval '14 days'
      GROUP BY 1
      ORDER BY 1
    `);
    const rows = Array.isArray(result) ? result : (result as any).rows ?? [];
    return { items: rows };
  });
}
