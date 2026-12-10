import type { FastifyInstance } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  messages,
  whatsappSessions,
} from "@codezap/database";
import { messageUpdateSchema } from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";

export default async function messageRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // Fila de aprovação: rascunhos da IA e mensagens que falharam ao enviar,
  // com o contexto necessário para decidir sem abrir cada conversa.
  app.get("/queue", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        body: messages.body,
        status: messages.status,
        aiMetadata: messages.aiMetadata,
        createdAt: messages.createdAt,
        conversationStatus: conversations.status,
        contactName: contacts.name,
        contactPushName: contacts.pushName,
        contactPhone: contacts.phone,
        sessionLabel: whatsappSessions.label,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(
        whatsappSessions,
        eq(whatsappSessions.id, conversations.sessionId),
      )
      .where(
        and(
          eq(messages.tenantId, tenantId),
          eq(messages.direction, "outbound"),
          inArray(messages.status, ["draft", "failed"]),
        ),
      )
      .orderBy(asc(messages.createdAt));
  });

  app.get("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [message] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, id), eq(messages.tenantId, tenantId)))
      .limit(1);
    if (!message) throw notFound("Mensagem");
    return message;
  });

  app.patch("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = messageUpdateSchema.parse(request.body);

    const [message] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, id), eq(messages.tenantId, tenantId)))
      .limit(1);
    if (!message) throw notFound("Mensagem");
    if (message.status !== "draft") {
      throw new AppError("Só é possível editar rascunhos", 409);
    }

    const [updated] = await db
      .update(messages)
      .set({ body: input.body.trim(), updatedAt: new Date() })
      .where(eq(messages.id, id))
      .returning();

    await publishEvent(tenantId, "message.updated", { message: updated });
    return updated;
  });

  app.post("/:id/approve", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [row] = await db
      .select({ message: messages, contact: contacts })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(and(eq(messages.id, id), eq(messages.tenantId, tenantId)))
      .limit(1);

    if (!row) throw notFound("Mensagem");
    if (row.message.status !== "draft" && row.message.status !== "failed") {
      throw new AppError("Mensagem já processada", 409);
    }
    if (row.contact.optOut) throw new AppError("Contacto fez opt-out", 409);

    const metadata = {
      ...(row.message.aiMetadata ?? {}),
      approvedBy: request.authUser!.sub,
      approvedAt: new Date().toISOString(),
    };

    const [updated] = await db
      .update(messages)
      .set({ status: "queued", aiMetadata: metadata, updatedAt: new Date() })
      .where(eq(messages.id, id))
      .returning();

    await enqueue(
      QUEUE_NAMES.outbound,
      { messageId: id },
      { jobId: `outbound-${id}`, replaceExisting: true },
    );
    await publishEvent(tenantId, "message.updated", { message: updated });

    return updated;
  });

  app.post("/:id/reject", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [message] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, id), eq(messages.tenantId, tenantId)))
      .limit(1);
    if (!message) throw notFound("Mensagem");
    if (message.status !== "draft" && message.status !== "failed") {
      throw new AppError(
        "Só é possível rejeitar rascunhos ou mensagens falhadas",
        409,
      );
    }

    const [updated] = await db
      .update(messages)
      .set({
        status: "cancelled",
        aiMetadata: {
          ...(message.aiMetadata ?? {}),
          rejectedBy: request.authUser!.sub,
          rejectedAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(messages.id, id))
      .returning();

    await publishEvent(tenantId, "message.updated", { message: updated });
    return updated;
  });
}
