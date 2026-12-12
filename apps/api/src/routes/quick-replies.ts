import type { FastifyInstance } from "fastify";
import { and, asc, eq, ilike, ne, or } from "drizzle-orm";
import { db, quickReplies } from "@codezap/database";
import {
  quickReplyCreateSchema,
  quickReplyUpdateSchema,
} from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

async function uniqueShortcut(
  tenantId: string,
  base: string,
  ignoreId?: string,
): Promise<string> {
  const root = base || "resposta";
  let candidate = root;
  let suffix = 1;
  for (;;) {
    const [existing] = await db
      .select({ id: quickReplies.id })
      .from(quickReplies)
      .where(
        and(
          eq(quickReplies.tenantId, tenantId),
          eq(quickReplies.shortcut, candidate),
          ignoreId ? ne(quickReplies.id, ignoreId) : undefined,
        ),
      )
      .limit(1);
    if (!existing) return candidate;
    suffix += 1;
    candidate = `${root.slice(0, 20)}-${suffix}`;
  }
}

export default async function quickReplyRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as { q?: string };
    const term = query.q?.trim();

    const filters = [eq(quickReplies.tenantId, tenantId)];
    if (term) {
      const pattern = `%${term}%`;
      const textFilter = or(
        ilike(quickReplies.shortcut, pattern),
        ilike(quickReplies.title, pattern),
        ilike(quickReplies.body, pattern),
      );
      if (textFilter) filters.push(textFilter);
    }

    return db
      .select()
      .from(quickReplies)
      .where(and(...filters))
      .orderBy(asc(quickReplies.title));
  });

  app.post("/", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = quickReplyCreateSchema.parse(request.body);
    const shortcut = await uniqueShortcut(
      tenantId,
      input.shortcut ?? slugify(input.title),
    );

    const [row] = await db
      .insert(quickReplies)
      .values({
        tenantId,
        shortcut,
        title: input.title,
        body: input.body,
        createdBy: request.authUser!.sub,
      })
      .returning();

    return reply.code(201).send(row);
  });

  app.patch("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = quickReplyUpdateSchema.parse(request.body);

    const [existing] = await db
      .select()
      .from(quickReplies)
      .where(
        and(eq(quickReplies.id, id), eq(quickReplies.tenantId, tenantId)),
      )
      .limit(1);
    if (!existing) throw notFound("Resposta rápida");

    if (input.shortcut && input.shortcut !== existing.shortcut) {
      const [clash] = await db
        .select({ id: quickReplies.id })
        .from(quickReplies)
        .where(
          and(
            eq(quickReplies.tenantId, tenantId),
            eq(quickReplies.shortcut, input.shortcut),
            ne(quickReplies.id, id),
          ),
        )
        .limit(1);
      if (clash) {
        throw new AppError("Já existe uma resposta com esse atalho", 409);
      }
    }

    const [updated] = await db
      .update(quickReplies)
      .set({
        ...(input.shortcut !== undefined ? { shortcut: input.shortcut } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        updatedAt: new Date(),
      })
      .where(eq(quickReplies.id, id))
      .returning();

    return updated;
  });

  app.delete("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [existing] = await db
      .select({ id: quickReplies.id })
      .from(quickReplies)
      .where(
        and(eq(quickReplies.id, id), eq(quickReplies.tenantId, tenantId)),
      )
      .limit(1);
    if (!existing) throw notFound("Resposta rápida");

    await db.delete(quickReplies).where(eq(quickReplies.id, id));
    return { ok: true };
  });
}
