import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { db, playbooks } from "@codezap/database";
import { playbookCreateSchema, playbookUpdateSchema } from "@codezap/shared";
import { notFound } from "../lib/errors.js";

export default async function playbookRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select()
      .from(playbooks)
      .where(eq(playbooks.tenantId, tenantId))
      .orderBy(desc(playbooks.createdAt));
  });

  app.get("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [playbook] = await db
      .select()
      .from(playbooks)
      .where(and(eq(playbooks.id, id), eq(playbooks.tenantId, tenantId)))
      .limit(1);
    if (!playbook) throw notFound("Playbook");
    return playbook;
  });

  app.post(
    "/",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = playbookCreateSchema.parse(request.body);
    const [playbook] = await db
      .insert(playbooks)
      .values({
        tenantId,
        name: input.name,
        description: input.description ?? null,
        status: input.status,
        triggerType: input.triggerType,
        triggerValue: input.triggerValue,
        definition: input.definition,
      })
      .returning();
    return reply.code(201).send(playbook);
    },
  );

  app.patch(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = playbookUpdateSchema.parse(request.body);
    const [playbook] = await db
      .update(playbooks)
      .set({
        ...input,
        description:
          input.description !== undefined ? input.description : undefined,
        updatedAt: new Date(),
      })
      .where(and(eq(playbooks.id, id), eq(playbooks.tenantId, tenantId)))
      .returning();
    if (!playbook) throw notFound("Playbook");
    return playbook;
    },
  );

  app.delete(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .delete(playbooks)
      .where(and(eq(playbooks.id, id), eq(playbooks.tenantId, tenantId)));
    return reply.code(204).send();
    },
  );
}
