import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  automationRules,
  db,
  users,
} from "@codezap/database";
import {
  automationRuleCreateSchema,
  automationRuleUpdateSchema,
} from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";

function normalizeTag(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, 32);
}

function parseKeywords(value: string | null | undefined): string {
  if (!value) return "";
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value.split(",")) {
    const keyword = raw.trim().toLowerCase();
    if (!keyword) continue;
    if (seen.has(keyword)) continue;
    seen.add(keyword);
    items.push(keyword.slice(0, 80));
  }
  return items.join(", ");
}

function normalizeTags(values: string[] | undefined): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of values) {
    const tag = normalizeTag(value);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags.slice(0, 12);
}

async function assertAssignee(tenantId: string, userId: string | null | undefined) {
  if (!userId) return;
  const [target] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!target) throw new AppError("Responsável inválido", 400);
}

export default async function automationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select()
      .from(automationRules)
      .where(eq(automationRules.tenantId, tenantId))
      .orderBy(desc(automationRules.priority), asc(automationRules.createdAt));
  });

  app.post(
    "/",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const input = automationRuleCreateSchema.parse(request.body);
      await assertAssignee(tenantId, input.assignUserId);

      const [rule] = await db
        .insert(automationRules)
        .values({
          tenantId,
          name: input.name,
          enabled: input.enabled ?? true,
          triggerType: input.triggerType,
          keywords: parseKeywords(input.keywords),
          tag: input.tag ? normalizeTag(input.tag) : null,
          replyBody: input.replyBody?.trim() || null,
          assignUserId: input.assignUserId ?? null,
          addTags: normalizeTags(input.addTags),
          pauseAi: input.pauseAi ?? false,
          priority: input.priority ?? 0,
          cooldownMinutes: input.cooldownMinutes ?? 0,
        })
        .returning();

      return reply.code(201).send(rule);
    },
  );

  app.patch(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const input = automationRuleUpdateSchema.parse(request.body);

      const [existing] = await db
        .select()
        .from(automationRules)
        .where(
          and(
            eq(automationRules.id, id),
            eq(automationRules.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!existing) throw notFound("Regra de automação");

      await assertAssignee(tenantId, input.assignUserId);

      const triggerType = input.triggerType ?? existing.triggerType;
      const tag =
        input.tag !== undefined
          ? input.tag
            ? normalizeTag(input.tag)
            : null
          : existing.tag;
      const keywords =
        input.keywords !== undefined
          ? parseKeywords(input.keywords)
          : existing.keywords;

      if (triggerType === "tag" && !tag?.trim()) {
        throw new AppError("Escolhe a etiqueta que ativa a regra", 400);
      }
      if (triggerType === "keyword" && !keywords.trim()) {
        throw new AppError("Indica pelo menos uma palavra-chave", 400);
      }

      const [updated] = await db
        .update(automationRules)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(input.triggerType !== undefined
            ? { triggerType: input.triggerType }
            : {}),
          ...(input.keywords !== undefined ? { keywords } : {}),
          ...(input.tag !== undefined ? { tag } : {}),
          ...(input.replyBody !== undefined
            ? { replyBody: input.replyBody?.trim() || null }
            : {}),
          ...(input.assignUserId !== undefined
            ? { assignUserId: input.assignUserId ?? null }
            : {}),
          ...(input.addTags !== undefined
            ? { addTags: normalizeTags(input.addTags) }
            : {}),
          ...(input.pauseAi !== undefined ? { pauseAi: input.pauseAi } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.cooldownMinutes !== undefined
            ? { cooldownMinutes: input.cooldownMinutes }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(automationRules.id, id))
        .returning();

      return updated;
    },
  );

  app.delete(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };

      const [existing] = await db
        .select({ id: automationRules.id })
        .from(automationRules)
        .where(
          and(
            eq(automationRules.id, id),
            eq(automationRules.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!existing) throw notFound("Regra de automação");

      await db.delete(automationRules).where(eq(automationRules.id, id));
      return { ok: true };
    },
  );
}
