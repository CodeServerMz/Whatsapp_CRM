import type { FastifyInstance } from "fastify";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { contacts, db } from "@codezap/database";
import { contactCreateSchema, contactUpdateSchema } from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";

export function normalizeChatId(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/\D/g, "");
  return `${digits}@c.us`;
}

export default async function contactRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      q?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Number(query.limit ?? 50), 200);
    const offset = Number(query.offset ?? 0);

    const where = query.q
      ? and(
          eq(contacts.tenantId, tenantId),
          or(
            ilike(contacts.name, `%${query.q}%`),
            ilike(contacts.phone, `%${query.q}%`),
            ilike(contacts.pushName, `%${query.q}%`),
          ),
        )
      : eq(contacts.tenantId, tenantId);

    const items = await db
      .select()
      .from(contacts)
      .where(where)
      .orderBy(desc(contacts.lastSeenAt), desc(contacts.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(contacts)
      .where(where);

    return { items, total: count, page: Math.floor(offset / limit) + 1, pageSize: limit };
  });

  app.get("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [contact] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.tenantId, tenantId)))
      .limit(1);
    if (!contact) throw notFound("Contacto");
    return contact;
  });

  app.post("/", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = contactCreateSchema.parse(request.body);
    const wahaChatId = normalizeChatId(input.phone);

    const [existing] = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.tenantId, tenantId), eq(contacts.wahaChatId, wahaChatId)),
      )
      .limit(1);
    if (existing) throw new AppError("Contacto já existe", 409);

    const [contact] = await db
      .insert(contacts)
      .values({
        tenantId,
        wahaChatId,
        phone: wahaChatId.split("@")[0],
        name: input.name ?? null,
        email: input.email ?? null,
        tags: input.tags,
        customFields: input.customFields,
        optOut: input.optOut,
      })
      .returning();

    return reply.code(201).send(contact);
  });

  app.patch("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = contactUpdateSchema.parse(request.body);

    const [existing] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Contacto");

    const [contact] = await db
      .update(contacts)
      .set({
        name: input.name ?? existing.name,
        email: input.email ?? existing.email,
        tags: input.tags ?? existing.tags,
        customFields: input.customFields ?? existing.customFields,
        optOut: input.optOut ?? existing.optOut,
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, id))
      .returning();

    return contact;
  });

  app.delete("/:id", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [existing] = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Contacto");
    await db.delete(contacts).where(eq(contacts.id, id));
    return reply.code(204).send();
  });
}
