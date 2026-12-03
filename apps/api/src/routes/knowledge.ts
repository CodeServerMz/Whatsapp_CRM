import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import {
  db,
  faqs,
  knowledgeBases,
  knowledgeDocuments,
  learningExamples,
} from "@codezap/database";
import {
  faqCreateSchema,
  knowledgeBaseCreateSchema,
  knowledgeDocumentCreateSchema,
} from "@codezap/shared";
import { retrieveKnowledge } from "@codezap/ai";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";

const TEXT_EXTENSIONS = [".txt", ".md", ".csv", ".json", ".log"];
const SUPPORTED_EXTENSIONS = [...TEXT_EXTENSIONS, ".pdf", ".docx"];

async function extractUploadedText(
  filename: string,
  buffer: Buffer,
): Promise<string> {
  const extension = `.${filename.split(".").pop()?.toLowerCase() ?? ""}`;

  if (extension === ".pdf") {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return result.text;
    } finally {
      await parser.destroy();
    }
  }

  if (extension === ".docx") {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }

  return buffer.toString("utf8");
}

export default async function knowledgeRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/bases", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select()
      .from(knowledgeBases)
      .where(eq(knowledgeBases.tenantId, tenantId))
      .orderBy(desc(knowledgeBases.createdAt));
  });

  app.post("/bases", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = knowledgeBaseCreateSchema.parse(request.body);
    const [base] = await db
      .insert(knowledgeBases)
      .values({
        tenantId,
        name: input.name,
        description: input.description ?? null,
      })
      .returning();
    return reply.code(201).send(base);
  });

  app.patch("/bases/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = knowledgeBaseCreateSchema.partial().parse(request.body);
    const [base] = await db
      .update(knowledgeBases)
      .set({
        name: input.name,
        description: input.description,
        updatedAt: new Date(),
      })
      .where(
        and(eq(knowledgeBases.id, id), eq(knowledgeBases.tenantId, tenantId)),
      )
      .returning();
    if (!base) throw notFound("Base de conhecimento");
    return base;
  });

  app.delete("/bases/:id", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .delete(knowledgeBases)
      .where(
        and(eq(knowledgeBases.id, id), eq(knowledgeBases.tenantId, tenantId)),
      );
    return reply.code(204).send();
  });

  app.get("/bases/:id/documents", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    return db
      .select()
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.knowledgeBaseId, id),
          eq(knowledgeDocuments.tenantId, tenantId),
        ),
      )
      .orderBy(desc(knowledgeDocuments.createdAt));
  });

  app.post("/bases/:id/documents", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = knowledgeDocumentCreateSchema.parse(request.body);

    const [base] = await db
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(eq(knowledgeBases.id, id), eq(knowledgeBases.tenantId, tenantId)),
      )
      .limit(1);
    if (!base) throw notFound("Base de conhecimento");

    const [document] = await db
      .insert(knowledgeDocuments)
      .values({
        tenantId,
        knowledgeBaseId: id,
        title: input.title,
        content: input.content,
        sourceType: input.sourceType,
        sourceUrl: input.sourceUrl ?? null,
        status: "processing",
        metadata: input.metadata,
      })
      .returning();

    await enqueue(QUEUE_NAMES.indexDocument, { documentId: document.id });
    return reply.code(201).send(document);
  });

  app.post("/bases/:id/upload", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [base] = await db
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(eq(knowledgeBases.id, id), eq(knowledgeBases.tenantId, tenantId)),
      )
      .limit(1);
    if (!base) throw notFound("Base de conhecimento");

    const file = await request.file();
    if (!file) throw new AppError("Nenhum ficheiro enviado");

    const extension = `.${file.filename.split(".").pop()?.toLowerCase() ?? ""}`;
    if (!SUPPORTED_EXTENSIONS.includes(extension)) {
      throw new AppError(
        `Formato não suportado (${extension}). Use ${SUPPORTED_EXTENSIONS.join(", ")}.`,
      );
    }

    const buffer = await file.toBuffer();
    let content = "";
    try {
      content = await extractUploadedText(file.filename, buffer);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new AppError(
        `Não foi possível extrair texto de ${file.filename}: ${message}`,
      );
    }
    content = content.replace(/\u0000/g, "").trim();
    if (!content) {
      throw new AppError(
        "O ficheiro não contém texto extraível. Se for um PDF digitalizado, envie uma versão com texto.",
      );
    }

    const title = (request.query as { title?: string } | undefined)?.title;

    const [document] = await db
      .insert(knowledgeDocuments)
      .values({
        tenantId,
        knowledgeBaseId: id,
        title: title ? String(title) : file.filename,
        content,
        sourceType: "file",
        status: "processing",
        metadata: { originalName: file.filename, mimetype: file.mimetype },
      })
      .returning();

    await enqueue(QUEUE_NAMES.indexDocument, { documentId: document.id });
    return reply.code(201).send(document);
  });

  app.post("/documents/:id/reindex", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const [document] = await db
      .select()
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.id, id),
          eq(knowledgeDocuments.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (!document) throw notFound("Documento");

    await db
      .update(knowledgeDocuments)
      .set({ status: "processing", error: null, updatedAt: new Date() })
      .where(eq(knowledgeDocuments.id, id));
    await enqueue(QUEUE_NAMES.indexDocument, { documentId: id });
    return { ok: true };
  });

  app.delete("/documents/:id", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .delete(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.id, id),
          eq(knowledgeDocuments.tenantId, tenantId),
        ),
      );
    return reply.code(204).send();
  });

  app.get("/faqs", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as { knowledgeBaseId?: string };
    const filters = [eq(faqs.tenantId, tenantId)];
    if (query.knowledgeBaseId) {
      filters.push(eq(faqs.knowledgeBaseId, query.knowledgeBaseId));
    }
    return db
      .select()
      .from(faqs)
      .where(and(...filters))
      .orderBy(desc(faqs.createdAt));
  });

  app.post("/faqs", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const input = faqCreateSchema.parse(request.body);
    const [faq] = await db
      .insert(faqs)
      .values({
        tenantId,
        question: input.question,
        answer: input.answer,
        knowledgeBaseId: input.knowledgeBaseId ?? null,
        agentId: input.agentId ?? null,
      })
      .returning();
    await enqueue(QUEUE_NAMES.indexFaq, { faqId: faq.id });
    return reply.code(201).send(faq);
  });

  app.patch("/faqs/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = faqCreateSchema.partial().parse(request.body);
    const [faq] = await db
      .update(faqs)
      .set({
        question: input.question,
        answer: input.answer,
        knowledgeBaseId: input.knowledgeBaseId,
        agentId: input.agentId,
        updatedAt: new Date(),
      })
      .where(and(eq(faqs.id, id), eq(faqs.tenantId, tenantId)))
      .returning();
    if (!faq) throw notFound("FAQ");
    await enqueue(QUEUE_NAMES.indexFaq, { faqId: faq.id });
    return faq;
  });

  app.delete("/faqs/:id", async (request, reply) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .delete(faqs)
      .where(and(eq(faqs.id, id), eq(faqs.tenantId, tenantId)));
    return reply.code(204).send();
  });

  app.post("/search", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const body = request.body as {
      query?: string;
      knowledgeBaseIds?: string[];
      topK?: number;
    };
    if (!body.query?.trim()) throw new AppError("Consulta vazia");
    const sources = await retrieveKnowledge({
      tenantId,
      query: body.query,
      knowledgeBaseIds: body.knowledgeBaseIds,
      topK: body.topK,
    });
    return { sources };
  });

  app.post("/reindex", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const [documents, faqRows, exampleRows] = await Promise.all([
      db
        .select({ id: knowledgeDocuments.id })
        .from(knowledgeDocuments)
        .where(eq(knowledgeDocuments.tenantId, tenantId)),
      db
        .select({ id: faqs.id })
        .from(faqs)
        .where(eq(faqs.tenantId, tenantId)),
      db
        .select({ id: learningExamples.id })
        .from(learningExamples)
        .where(eq(learningExamples.tenantId, tenantId)),
    ]);

    if (documents.length > 0) {
      await db
        .update(knowledgeDocuments)
        .set({ status: "processing", error: null, updatedAt: new Date() })
        .where(eq(knowledgeDocuments.tenantId, tenantId));
    }

    await Promise.all([
      ...documents.map((document) =>
        enqueue(QUEUE_NAMES.indexDocument, { documentId: document.id }),
      ),
      ...faqRows.map((faq) =>
        enqueue(QUEUE_NAMES.indexFaq, { faqId: faq.id }),
      ),
      ...exampleRows.map((example) =>
        enqueue(QUEUE_NAMES.indexExample, { exampleId: example.id }),
      ),
    ]);

    return {
      enqueued: {
        documents: documents.length,
        faqs: faqRows.length,
        examples: exampleRows.length,
      },
    };
  });
}
