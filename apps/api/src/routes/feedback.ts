import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  conversations,
  db,
  faqs,
  feedback,
  learningExamples,
  messages,
} from "@codezap/database";
import { feedbackCreateSchema, promoteFeedbackSchema } from "@codezap/shared";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";

export default async function feedbackRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as { rating?: string; limit?: string };
    const limit = Math.min(Number(query.limit ?? 50), 200);
    const filters = [eq(feedback.tenantId, tenantId)];
    if (query.rating) filters.push(eq(feedback.rating, query.rating));

    return db
      .select({
        id: feedback.id,
        rating: feedback.rating,
        correctedResponse: feedback.correctedResponse,
        notes: feedback.notes,
        appliedToLearning: feedback.appliedToLearning,
        createdAt: feedback.createdAt,
        messageId: feedback.messageId,
        agentId: feedback.agentId,
        conversationId: feedback.conversationId,
        originalResponse: messages.body,
        conversationPreview: conversations.lastMessagePreview,
      })
      .from(feedback)
      .innerJoin(messages, eq(messages.id, feedback.messageId))
      .innerJoin(conversations, eq(conversations.id, feedback.conversationId))
      .where(and(...filters))
      .orderBy(desc(feedback.createdAt))
      .limit(limit);
  });

  app.post("/", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = feedbackCreateSchema.parse(request.body);

    const [row] = await db
      .select({ message: messages })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(eq(messages.id, input.messageId), eq(messages.tenantId, tenantId)),
      )
      .limit(1);
    if (!row) throw notFound("Mensagem");

    const [feedbackRow] = await db
      .insert(feedback)
      .values({
        tenantId,
        messageId: input.messageId,
        conversationId: row.message.conversationId,
        agentId: row.message.agentId,
        rating: input.rating,
        correctedResponse: input.correctedResponse ?? null,
        notes: input.notes ?? null,
        reviewerUserId: request.authUser!.sub,
      })
      .returning();

    return reply.code(201).send(feedbackRow);
  });

  app.post(
    "/:id/promote",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = promoteFeedbackSchema.parse(request.body);

    const [row] = await db
      .select({ feedback: feedback, message: messages })
      .from(feedback)
      .innerJoin(messages, eq(messages.id, feedback.messageId))
      .where(and(eq(feedback.id, id), eq(feedback.tenantId, tenantId)))
      .limit(1);
    if (!row) throw notFound("Feedback");

    if (!row.feedback.correctedResponse && input.learningExample) {
      throw new AppError("Adicione uma resposta corrigida antes de promover", 400);
    }

    const created: { learningExampleId?: string; faqId?: string } = {};

    if (input.learningExample && row.feedback.correctedResponse) {
      const userMessages = await db
        .select({ body: messages.body })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, row.feedback.conversationId),
            eq(messages.direction, "inbound"),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      const [example] = await db
        .insert(learningExamples)
        .values({
          tenantId,
          agentId: row.message.agentId,
          input: userMessages[0]?.body ?? row.message.body,
          idealOutput: row.feedback.correctedResponse,
          source: "feedback",
        })
        .returning();

      created.learningExampleId = example.id;
      await enqueue(QUEUE_NAMES.indexExample, { exampleId: example.id });
    }

    if (input.faq && row.feedback.correctedResponse) {
      const [faq] = await db
        .insert(faqs)
        .values({
          tenantId,
          knowledgeBaseId: input.knowledgeBaseId ?? null,
          agentId: row.message.agentId,
          question: row.message.body.slice(0, 1000),
          answer: row.feedback.correctedResponse,
          status: "active",
          source: "feedback",
          isActive: true,
        })
        .returning();
      created.faqId = faq.id;
      await enqueue(QUEUE_NAMES.indexFaq, { faqId: faq.id });
    }

    await db
      .update(feedback)
      .set({ appliedToLearning: true, updatedAt: new Date() })
      .where(eq(feedback.id, id));

    return { ok: true, ...created };
    },
  );

  app.get("/stats", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const [stats] = await db
      .select({
        good: sql<number>`count(*) filter (where ${feedback.rating} = 'good')::int`,
        bad: sql<number>`count(*) filter (where ${feedback.rating} = 'bad')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(feedback)
      .where(eq(feedback.tenantId, tenantId));

    const score = stats.total > 0 ? stats.good / stats.total : 0;
    return { ...stats, score };
  });
}
