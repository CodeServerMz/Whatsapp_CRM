import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  agentKnowledgeBases,
  agentPlaybooks,
  agentVersions,
  agents,
  db,
  knowledgeBases,
  playbooks,
  tenants,
} from "@codezap/database";
import {
  agentCreateSchema,
  agentTestSchema,
  agentUpdateSchema,
  type RagSource,
} from "@codezap/shared";
import { generateReply, retrieveKnowledge, retrieveLearningExamples } from "@codezap/ai";
import { notFound } from "../lib/errors.js";

async function loadAgent(tenantId: string, id: string) {
  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, id), eq(agents.tenantId, tenantId)))
    .limit(1);
  if (!agent) throw notFound("Agente");

  const knowledgeBaseLinks = await db
    .select({ knowledgeBaseId: agentKnowledgeBases.knowledgeBaseId })
    .from(agentKnowledgeBases)
    .where(eq(agentKnowledgeBases.agentId, id));

  const playbookLinks = await db
    .select({ playbookId: agentPlaybooks.playbookId })
    .from(agentPlaybooks)
    .where(eq(agentPlaybooks.agentId, id));

  return {
    ...agent,
    knowledgeBaseIds: knowledgeBaseLinks.map((link) => link.knowledgeBaseId),
    playbookIds: playbookLinks.map((link) => link.playbookId),
  };
}

async function setAgentLinks(
  tx: typeof db,
  agentId: string,
  knowledgeBaseIds?: string[],
  playbookIds?: string[],
) {
  if (knowledgeBaseIds) {
    await tx
      .delete(agentKnowledgeBases)
      .where(eq(agentKnowledgeBases.agentId, agentId));
    if (knowledgeBaseIds.length > 0) {
      await tx
        .insert(agentKnowledgeBases)
        .values(knowledgeBaseIds.map((knowledgeBaseId) => ({ agentId, knowledgeBaseId })));
    }
  }
  if (playbookIds) {
    await tx.delete(agentPlaybooks).where(eq(agentPlaybooks.agentId, agentId));
    if (playbookIds.length > 0) {
      await tx
        .insert(agentPlaybooks)
        .values(playbookIds.map((playbookId) => ({ agentId, playbookId })));
    }
  }
}

export default async function agentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const list = await db
      .select()
      .from(agents)
      .where(eq(agents.tenantId, tenantId))
      .orderBy(desc(agents.isDefault), asc(agents.name));

    const ids = list.map((agent) => agent.id);
    const kbLinks = ids.length
      ? await db
          .select()
          .from(agentKnowledgeBases)
          .where(inArray(agentKnowledgeBases.agentId, ids))
      : [];
    const playbookLinks = ids.length
      ? await db
          .select()
          .from(agentPlaybooks)
          .where(inArray(agentPlaybooks.agentId, ids))
      : [];

    return list.map((agent) => ({
      ...agent,
      knowledgeBaseIds: kbLinks
        .filter((link) => link.agentId === agent.id)
        .map((link) => link.knowledgeBaseId),
      playbookIds: playbookLinks
        .filter((link) => link.agentId === agent.id)
        .map((link) => link.playbookId),
    }));
  });

  app.get("/:id", async (request) => {
    const { id } = request.params as { id: string };
    return loadAgent(request.authUser!.tenantId, id);
  });

  app.post(
    "/",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = agentCreateSchema.parse(request.body);

    const result = await db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(agents)
          .set({ isDefault: false })
          .where(eq(agents.tenantId, tenantId));
      }

      const [agent] = await tx
        .insert(agents)
        .values({
          tenantId,
          name: input.name,
          description: input.description ?? null,
          model: input.model,
          temperature: input.temperature,
          maxTokens: input.maxTokens,
          systemPrompt: input.systemPrompt,
          persona: input.persona,
          mode: input.mode,
          status: input.status,
          handoffRules: input.handoffRules,
          guardrails: input.guardrails,
          isDefault: input.isDefault,
          version: 1,
        })
        .returning();

      await setAgentLinks(
        tx as unknown as typeof db,
        agent.id,
        input.knowledgeBaseIds,
        input.playbookIds,
      );

      await tx.insert(agentVersions).values({
        agentId: agent.id,
        tenantId,
        version: 1,
        snapshot: agent as unknown as Record<string, unknown>,
        notes: "Criação do agente",
        createdBy: request.authUser!.sub,
      });

      return agent;
    });

    return reply.code(201).send(await loadAgent(tenantId, result.id));
    },
  );

  app.patch(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = agentUpdateSchema.parse(request.body);
    const current = await loadAgent(tenantId, id);

    const result = await db.transaction(async (tx) => {
      if (input.isDefault === true) {
        await tx
          .update(agents)
          .set({ isDefault: false })
          .where(eq(agents.tenantId, tenantId));
      }

      const [updated] = await tx
        .update(agents)
        .set({
          name: input.name ?? current.name,
          description:
            input.description !== undefined ? input.description : current.description,
          model: input.model ?? current.model,
          temperature: input.temperature ?? current.temperature,
          maxTokens: input.maxTokens ?? current.maxTokens,
          systemPrompt: input.systemPrompt ?? current.systemPrompt,
          persona: input.persona
            ? { ...(current.persona ?? {}), ...input.persona }
            : current.persona,
          mode: input.mode ?? current.mode,
          status: input.status ?? current.status,
          handoffRules: input.handoffRules ?? current.handoffRules,
          guardrails: input.guardrails ?? current.guardrails,
          isDefault: input.isDefault ?? current.isDefault,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(agents.id, id))
        .returning();

      await setAgentLinks(
        tx as unknown as typeof db,
        id,
        input.knowledgeBaseIds,
        input.playbookIds,
      );

      await tx.insert(agentVersions).values({
        agentId: id,
        tenantId,
        version: current.version,
        snapshot: current as unknown as Record<string, unknown>,
        notes: "Versão anterior à atualização",
        createdBy: request.authUser!.sub,
      });

      return updated;
    });

    return loadAgent(tenantId, result.id);
    },
  );

  app.delete(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [agent] = await db
      .select()
      .from(agents)
      .where(and(eq(agents.id, id), eq(agents.tenantId, tenantId)))
      .limit(1);
    if (!agent) throw notFound("Agente");
    await db.delete(agents).where(eq(agents.id, id));
    return reply.code(204).send();
    },
  );

  app.get("/:id/versions", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await loadAgent(tenantId, id);
    return db
      .select()
      .from(agentVersions)
      .where(eq(agentVersions.agentId, id))
      .orderBy(desc(agentVersions.version), desc(agentVersions.createdAt));
  });

  app.post(
    "/:id/versions/:versionId/rollback",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id, versionId } = request.params as { id: string; versionId: string };
    await loadAgent(tenantId, id);

    const [version] = await db
      .select()
      .from(agentVersions)
      .where(
        and(
          eq(agentVersions.id, versionId),
          eq(agentVersions.agentId, id),
          eq(agentVersions.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (!version) throw notFound("Versão");

    const snapshot = version.snapshot as Record<string, any>;
    const current = await loadAgent(tenantId, id);

    await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(agents)
        .set({
          name: snapshot.name ?? current.name,
          description: snapshot.description ?? current.description,
          model: snapshot.model ?? current.model,
          temperature: snapshot.temperature ?? current.temperature,
          maxTokens: snapshot.maxTokens ?? current.maxTokens,
          systemPrompt: snapshot.systemPrompt ?? current.systemPrompt,
          persona: snapshot.persona ?? current.persona,
          mode: snapshot.mode ?? current.mode,
          status: snapshot.status ?? current.status,
          handoffRules: snapshot.handoffRules ?? current.handoffRules,
          guardrails: snapshot.guardrails ?? current.guardrails,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(agents.id, id))
        .returning();

      await setAgentLinks(
        tx as unknown as typeof db,
        id,
        Array.isArray(snapshot.knowledgeBaseIds) ? snapshot.knowledgeBaseIds : undefined,
        Array.isArray(snapshot.playbookIds) ? snapshot.playbookIds : undefined,
      );

      await tx.insert(agentVersions).values({
        agentId: id,
        tenantId,
        version: updated.version,
        snapshot: updated as unknown as Record<string, unknown>,
        notes: `Rollback para versão ${version.version}`,
        createdBy: request.authUser!.sub,
      });
    });

    return loadAgent(tenantId, id);
    },
  );

  app.post(
    "/:id/test",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = agentTestSchema.parse(request.body);
    const agent = await loadAgent(tenantId, id);

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    let sources: RagSource[] = [];
    let examples: { input: string; idealOutput: string }[] = [];
    try {
      sources = await retrieveKnowledge({
        tenantId,
        agentId: id,
        knowledgeBaseIds: agent.knowledgeBaseIds,
        query: input.message,
      });
      examples = await retrieveLearningExamples({
        tenantId,
        agentId: id,
        query: input.message,
      });
    } catch (error) {
      app.log.warn({ err: error }, "Falha ao obter contexto RAG no teste");
    }

    const result = await generateReply({
      agent: {
        name: agent.name,
        systemPrompt: agent.systemPrompt,
        persona: agent.persona,
        handoffRules: agent.handoffRules,
        guardrails: agent.guardrails,
        model: agent.model,
        temperature: agent.temperature,
        maxTokens: agent.maxTokens,
      },
      companyName: tenant?.name ?? "Empresa",
      message: input.message,
      history: input.history,
      sources,
      examples,
    });

    return {
      ...result,
      sources: sources.map((source) => ({
        title: source.title,
        kind: source.kind,
        score: source.score,
      })),
      examplesUsed: examples.length,
    };
    },
  );

  app.get("/:id/knowledge-bases", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const agent = await loadAgent(tenantId, id);
    if (agent.knowledgeBaseIds.length === 0) return [];
    return db
      .select()
      .from(knowledgeBases)
      .where(inArray(knowledgeBases.id, agent.knowledgeBaseIds));
  });

  app.get("/:id/playbooks", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const agent = await loadAgent(tenantId, id);
    if (agent.playbookIds.length === 0) return [];
    return db
      .select()
      .from(playbooks)
      .where(inArray(playbooks.id, agent.playbookIds));
  });
}

export { loadAgent };
