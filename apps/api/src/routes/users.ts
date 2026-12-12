import type { FastifyInstance } from "fastify";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, tenants, users } from "@codezap/database";
import {
  createUserSchema,
  tenantSettingsSchema,
  updateUserSchema,
} from "@codezap/shared";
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
        phone: users.phone,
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
      const auth = request.authUser!;
      const tenantId = auth.tenantId;
      const input = createUserSchema.parse(request.body);

      if (input.role === "owner" && auth.role !== "owner") {
        throw new AppError("Só um owner pode criar outro owner", 403);
      }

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
          phone: input.phone?.trim() || null,
          passwordHash,
          role: input.role,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          phone: users.phone,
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
      const auth = request.authUser!;
      const tenantId = auth.tenantId;
      const { id } = request.params as { id: string };
      const input = updateUserSchema.parse(request.body);

      const [existing] = await db
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
        .limit(1);
      if (!existing) throw notFound("Utilizador");

      if (existing.role === "owner" && auth.role !== "owner") {
        throw new AppError("Só um owner pode alterar outro owner", 403);
      }
      if (input.role === "owner" && auth.role !== "owner") {
        throw new AppError("Só um owner pode promover outro owner", 403);
      }

      const removesActiveOwner =
        existing.role === "owner" &&
        ((input.role !== undefined && input.role !== "owner") ||
          (input.status !== undefined && input.status !== "active"));
      if (removesActiveOwner) {
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              eq(users.tenantId, tenantId),
              eq(users.role, "owner"),
              eq(users.status, "active"),
              ne(users.id, id),
            ),
          );
        if (count === 0) {
          throw new AppError("Não é possível remover o último owner ativo", 409);
        }
      }

      const values: {
        updatedAt: Date;
        name?: string;
        role?: string;
        status?: string;
        passwordHash?: string;
        phone?: string | null;
      } = { updatedAt: new Date() };
      if (input.name !== undefined) values.name = input.name;
      if (input.role !== undefined) values.role = input.role;
      if (input.status !== undefined) values.status = input.status;
      if (input.phone !== undefined) values.phone = input.phone?.trim() || null;
      if (input.password !== undefined) {
        values.passwordHash = await hashPassword(input.password);
      }

      const [user] = await db
        .update(users)
        .set(values)
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          phone: users.phone,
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

      if (input.escalationUserId) {
        const [target] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, input.escalationUserId), eq(users.tenantId, tenantId)))
          .limit(1);
        if (!target) throw new AppError("Utilizador de escalação inválido", 400);
      }

      if (input.escalationSecondUserId) {
        const [target] = await db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.id, input.escalationSecondUserId),
              eq(users.tenantId, tenantId),
            ),
          )
          .limit(1);
        if (!target) {
          throw new AppError("Segundo responsável de escalação inválido", 400);
        }
      }

      const settings = {
        ...(tenant.settings ?? {}),
        ...(input.aiModel ? { aiModel: input.aiModel } : {}),
        ...(input.aiEmbeddingModel
          ? { aiEmbeddingModel: input.aiEmbeddingModel }
          : {}),
        ...(input.defaultMode ? { defaultMode: input.defaultMode } : {}),
        ...(input.autoReply !== undefined ? { autoReply: input.autoReply } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
        ...(input.escalationEnabled !== undefined
          ? { escalationEnabled: input.escalationEnabled }
          : {}),
        ...(input.escalationUserId !== undefined
          ? { escalationUserId: input.escalationUserId }
          : {}),
        ...(input.escalationWhatsapp !== undefined
          ? { escalationWhatsapp: input.escalationWhatsapp }
          : {}),
        ...(input.escalationEmail !== undefined
          ? { escalationEmail: input.escalationEmail }
          : {}),
        ...(input.escalationCooldownMinutes !== undefined
          ? { escalationCooldownMinutes: input.escalationCooldownMinutes }
          : {}),
        ...(input.escalationSlaEnabled !== undefined
          ? { escalationSlaEnabled: input.escalationSlaEnabled }
          : {}),
        ...(input.escalationSlaMinutes !== undefined
          ? { escalationSlaMinutes: input.escalationSlaMinutes }
          : {}),
        ...(input.escalationSecondAfterMinutes !== undefined
          ? { escalationSecondAfterMinutes: input.escalationSecondAfterMinutes }
          : {}),
        ...(input.escalationSecondUserId !== undefined
          ? { escalationSecondUserId: input.escalationSecondUserId }
          : {}),
        ...(input.businessHoursEnabled !== undefined
          ? { businessHoursEnabled: input.businessHoursEnabled }
          : {}),
        ...(input.businessHours !== undefined
          ? { businessHours: input.businessHours }
          : {}),
        ...(input.outsideHoursMessage !== undefined
          ? { outsideHoursMessage: input.outsideHoursMessage }
          : {}),
        ...(input.outsideHoursCooldownMinutes !== undefined
          ? {
              outsideHoursCooldownMinutes:
                input.outsideHoursCooldownMinutes,
            }
          : {}),
        ...(input.followUpEnabled !== undefined
          ? { followUpEnabled: input.followUpEnabled }
          : {}),
        ...(input.followUpAfterMinutes !== undefined
          ? { followUpAfterMinutes: input.followUpAfterMinutes }
          : {}),
        ...(input.followUpMessage !== undefined
          ? { followUpMessage: input.followUpMessage }
          : {}),
        ...(input.followUpMax !== undefined
          ? { followUpMax: input.followUpMax }
          : {}),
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
