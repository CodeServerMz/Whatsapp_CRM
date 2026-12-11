import type { FastifyInstance } from "fastify";
import { and, desc, eq, ilike, isNotNull, or, sql } from "drizzle-orm";
import { agents, db, learningExamples } from "@codezap/database";
import {
  learningExampleCreateSchema,
  learningExampleUpdateSchema,
} from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function withoutEmbedding<T extends { embedding: unknown }>(row: T) {
  const { embedding: _embedding, ...rest } = row;
  return rest;
}

async function assertAgent(tenantId: string, agentId: string) {
  if (!UUID_RE.test(agentId)) throw new AppError("Agente inválido", 400);
  const [agent] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.tenantId, tenantId)))
    .limit(1);
  if (!agent) throw new AppError("Agente inválido", 400);
}

export default async function learningRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // Indicadores de qualidade da base de aprendizagem.
  app.get("/stats", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const [row] = await db
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${learningExamples.isActive})::int`,
        inactive: sql<number>`count(*) filter (where not ${learningExamples.isActive})::int`,
        indexed: sql<number>`count(*) filter (where ${learningExamples.embedding} is not null)::int`,
        pending: sql<number>`count(*) filter (where ${learningExamples.embedding} is null)::int`,
        feedback: sql<number>`count(*) filter (where ${learningExamples.source} = 'feedback')::int`,
        escalation: sql<number>`count(*) filter (where ${learningExamples.source} = 'escalation')::int`,
        history: sql<number>`count(*) filter (where ${learningExamples.source} = 'history')::int`,
        manual: sql<number>`count(*) filter (where ${learningExamples.source} = 'manual')::int`,
      })
      .from(learningExamples)
      .where(eq(learningExamples.tenantId, tenantId));

    return (
      row ?? {
        total: 0,
        active: 0,
        inactive: 0,
        indexed: 0,
        pending: 0,
        feedback: 0,
        escalation: 0,
        history: 0,
        manual: 0,
      }
    );
  });

  app.get("/examples", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      agentId?: string;
      active?: string;
      source?: string;
      q?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    const offset = Math.max(Number(query.offset ?? 0), 0);

    const filters = [eq(learningExamples.tenantId, tenantId)];

    const agentId = query.agentId?.trim();
    if (agentId === "none") {
      filters.push(sql`${learningExamples.agentId} is null`);
    } else if (agentId) {
      if (!UUID_RE.test(agentId)) throw new AppError("Agente inválido", 400);
      filters.push(eq(learningExamples.agentId, agentId));
    }

    if (query.active === "true") filters.push(eq(learningExamples.isActive, true));
    if (query.active === "false")
      filters.push(eq(learningExamples.isActive, false));

    const source = query.source?.trim();
    if (source) filters.push(eq(learningExamples.source, source));

    const term = query.q?.trim();
    if (term) {
      const pattern = `%${term}%`;
      const textFilter = or(
        ilike(learningExamples.input, pattern),
        ilike(learningExamples.idealOutput, pattern),
      );
      if (textFilter) filters.push(textFilter);
    }

    const where = and(...filters);

    const [rows, [count]] = await Promise.all([
      db
        .select({
          id: learningExamples.id,
          agentId: learningExamples.agentId,
          agentName: agents.name,
          input: learningExamples.input,
          idealOutput: learningExamples.idealOutput,
          source: learningExamples.source,
          isActive: learningExamples.isActive,
          hasEmbedding: isNotNull(learningExamples.embedding),
          createdAt: learningExamples.createdAt,
          updatedAt: learningExamples.updatedAt,
        })
        .from(learningExamples)
        .leftJoin(agents, eq(agents.id, learningExamples.agentId))
        .where(where)
        .orderBy(desc(learningExamples.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(learningExamples)
        .where(where),
    ]);

    return { items: rows, total: count?.total ?? 0 };
  });

  app.post(
    "/examples",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const input = learningExampleCreateSchema.parse(request.body);

      if (input.agentId) await assertAgent(tenantId, input.agentId);

      const [example] = await db
        .insert(learningExamples)
        .values({
          tenantId,
          agentId: input.agentId ?? null,
          input: input.input,
          idealOutput: input.idealOutput,
          source: "manual",
          isActive: input.isActive,
        })
        .returning();

      if (example.isActive) {
        await enqueue(QUEUE_NAMES.indexExample, { exampleId: example.id }).catch(
          () => undefined,
        );
      }

      return reply.code(201).send(withoutEmbedding(example));
    },
  );

  app.patch(
    "/examples/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const input = learningExampleUpdateSchema.parse(request.body);

      const [existing] = await db
        .select()
        .from(learningExamples)
        .where(
          and(
            eq(learningExamples.id, id),
            eq(learningExamples.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!existing) throw notFound("Exemplo");

      if (input.agentId) await assertAgent(tenantId, input.agentId);

      const [updated] = await db
        .update(learningExamples)
        .set({
          ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
          ...(input.input !== undefined ? { input: input.input } : {}),
          ...(input.idealOutput !== undefined
            ? { idealOutput: input.idealOutput }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(eq(learningExamples.id, id))
        .returning();

      // Qualquer alteração ao par pergunta/resposta invalida o embedding.
      const textChanged =
        (input.input !== undefined && input.input !== existing.input) ||
        (input.idealOutput !== undefined &&
          input.idealOutput !== existing.idealOutput) ||
        (input.agentId !== undefined && input.agentId !== existing.agentId);

      if (updated.isActive && (textChanged || !existing.embedding)) {
        await enqueue(QUEUE_NAMES.indexExample, { exampleId: updated.id }).catch(
          () => undefined,
        );
      }

      return withoutEmbedding(updated);
    },
  );

  app.post(
    "/examples/:id/reindex",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const [existing] = await db
        .select({ id: learningExamples.id })
        .from(learningExamples)
        .where(
          and(
            eq(learningExamples.id, id),
            eq(learningExamples.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!existing) throw notFound("Exemplo");

      await enqueue(QUEUE_NAMES.indexExample, { exampleId: id });
      return { ok: true };
    },
  );

  app.delete(
    "/examples/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const [existing] = await db
        .select({ id: learningExamples.id })
        .from(learningExamples)
        .where(
          and(
            eq(learningExamples.id, id),
            eq(learningExamples.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!existing) throw notFound("Exemplo");

      await db.delete(learningExamples).where(eq(learningExamples.id, id));
      return { ok: true };
    },
  );
}
