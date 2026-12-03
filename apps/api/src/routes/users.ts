import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { db, tenants, users } from "@codezap/database";
import { createUserSchema, tenantSettingsSchema } from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { hashPassword } from "../lib/passwords.js";

export default async function userRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.tenantId, tenantId));
  });

  app.post(
    "/",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const input = createUserSchema.parse(request.body);

      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, input.email))
        .limit(1);
      if (existing) throw new AppError("Email já registado", 409);

      const passwordHash = await hashPassword(input.password);
      const [user] = await db
        .insert(users)
        .values({
          tenantId,
          name: input.name,
          email: input.email,
          passwordHash,
          role: input.role,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          status: users.status,
          createdAt: users.createdAt,
        });

      return reply.code(201).send(user);
    },
  );

  app.patch(
    "/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const body = request.body as {
        name?: string;
        role?: string;
        status?: string;
        password?: string;
      };

      const [existing] = await db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
        .limit(1);
      if (!existing) throw notFound("Utilizador");

      const values: Record<string, unknown> = { updatedAt: new Date() };
      if (body.name) values.name = body.name;
      if (body.role) values.role = body.role;
      if (body.status) values.status = body.status;
      if (body.password) values.passwordHash = await hashPassword(body.password);

      const [user] = await db
        .update(users)
        .set(values)
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          status: users.status,
        });

      return user;
    },
  );

  app.get("/tenant", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw notFound("Empresa");
    return tenant;
  });

  app.patch(
    "/tenant",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const input = tenantSettingsSchema.parse(request.body);

      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      if (!tenant) throw notFound("Empresa");

      const settings = {
        ...(tenant.settings ?? {}),
        ...(input.aiModel ? { aiModel: input.aiModel } : {}),
        ...(input.aiEmbeddingModel
          ? { aiEmbeddingModel: input.aiEmbeddingModel }
          : {}),
        ...(input.defaultMode ? { defaultMode: input.defaultMode } : {}),
        ...(input.autoReply !== undefined ? { autoReply: input.autoReply } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
      };

      const [updated] = await db
        .update(tenants)
        .set({
          name: input.name ?? tenant.name,
          settings,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenantId))
        .returning();

      return updated;
    },
  );
}
