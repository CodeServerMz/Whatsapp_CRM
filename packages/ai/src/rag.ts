import { and, eq, isNull, or, sql } from "drizzle-orm";
import {
  db,
  faqs,
  knowledgeChunks,
  knowledgeDocuments,
  learningExamples,
} from "@codezap/database";
import type { RagSource } from "@codezap/shared";
import { ollamaEmbed, ollamaEmbedOne } from "./ollama.js";

function vectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export interface RetrieveKnowledgeInput {
  tenantId: string;
  agentId?: string | null;
  knowledgeBaseIds?: string[];
  query: string;
  topK?: number;
  minScore?: number;
}

async function hasEmbeddedKnowledge(
  input: RetrieveKnowledgeInput,
): Promise<boolean> {
  const baseIds = input.knowledgeBaseIds ?? [];
  const documentFilter =
    baseIds.length > 0
      ? sql` AND d.knowledge_base_id IN (${sql.join(
          baseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql``;
  const faqFilter =
    baseIds.length > 0
      ? sql` AND (knowledge_base_id IS NULL OR knowledge_base_id IN (${sql.join(
          baseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`
      : sql``;

  const result = await db.execute(sql`
    SELECT (
      EXISTS(
        SELECT 1 FROM knowledge_chunks c
        JOIN knowledge_documents d ON d.id = c.document_id
        WHERE c.tenant_id = ${input.tenantId}
          AND c.embedding IS NOT NULL${documentFilter}
      )
      OR EXISTS(
        SELECT 1 FROM faqs
        WHERE tenant_id = ${input.tenantId}
          AND is_active = true
          AND status = 'active'
          AND embedding IS NOT NULL${faqFilter}
      )
    ) AS present
  `);

  return Boolean(rows(result)[0]?.present);
}

export async function retrieveKnowledge(
  input: RetrieveKnowledgeInput,
): Promise<RagSource[]> {
  const topK = input.topK ?? Number(process.env.RAG_TOP_K ?? 6);
  const minScore = input.minScore ?? Number(process.env.RAG_MIN_SCORE ?? 0.2);

  if (!(await hasEmbeddedKnowledge(input))) {
    return keywordSearch(input);
  }

  let embedding: number[] | null = null;
  try {
    embedding = await ollamaEmbedOne(input.query);
  } catch (error) {
    console.warn("[rag] embeddings indisponíveis, a usar pesquisa por texto:", (error as Error).message);
  }

  if (embedding) {
    const literal = vectorLiteral(embedding);
    const baseIds = input.knowledgeBaseIds ?? [];
    const documentFilter =
      baseIds.length > 0
        ? sql` AND d.knowledge_base_id IN (${sql.join(
            baseIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
        : sql``;
    const faqFilter =
      baseIds.length > 0
        ? sql` AND (knowledge_base_id IS NULL OR knowledge_base_id IN (${sql.join(
            baseIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )}))`
        : sql``;

    const docResult = await db.execute(sql`
      SELECT c.id, d.title, c.content,
             1 - (c.embedding <=> ${literal}::vector) AS score
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.id = c.document_id
      WHERE c.tenant_id = ${input.tenantId}
        AND c.embedding IS NOT NULL${documentFilter}
      ORDER BY c.embedding <=> ${literal}::vector
      LIMIT ${topK}
    `);

    const faqResult = await db.execute(sql`
      SELECT id, question AS title, answer AS content,
             1 - (embedding <=> ${literal}::vector) AS score
      FROM faqs
      WHERE tenant_id = ${input.tenantId}
        AND is_active = true
        AND status = 'active'
        AND embedding IS NOT NULL${faqFilter}
      ORDER BY embedding <=> ${literal}::vector
      LIMIT ${topK}
    `);

    const sources: RagSource[] = [
      ...rows(docResult).map((row) => ({
        id: String(row.id),
        title: String(row.title),
        content: String(row.content),
        score: Number(row.score),
        kind: "document" as const,
      })),
      ...rows(faqResult).map((row) => ({
        id: String(row.id),
        title: `FAQ: ${String(row.title)}`,
        content: String(row.content),
        score: Number(row.score),
        kind: "faq" as const,
      })),
    ];

    return sources
      .filter((source) => source.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  return keywordSearch(input);
}

async function keywordSearch(input: RetrieveKnowledgeInput): Promise<RagSource[]> {
  const terms = input.query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((term) => term.length > 3)
    .slice(0, 5);

  if (terms.length === 0) return [];

  const likeConditions = terms.flatMap((term) => {
    const like = `%${term}%`;
    return [
      sql`c.content ILIKE ${like}`,
      sql`d.title ILIKE ${like}`,
    ];
  });
  const contentMatch = sql.join(likeConditions, sql` OR `);
  const faqMatch = sql.join(
    terms.flatMap((term) => {
      const like = `%${term}%`;
      return [sql`question ILIKE ${like}`, sql`answer ILIKE ${like}`];
    }),
    sql` OR `,
  );

  const baseIds = input.knowledgeBaseIds ?? [];
  const documentFilter =
    baseIds.length > 0
      ? sql` AND d.knowledge_base_id IN (${sql.join(
          baseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql``;
  const faqFilter =
    baseIds.length > 0
      ? sql` AND (knowledge_base_id IS NULL OR knowledge_base_id IN (${sql.join(
          baseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`
      : sql``;

  const result = await db.execute(sql`
    SELECT c.id, d.title, c.content, 0.3 AS score
    FROM knowledge_chunks c
    JOIN knowledge_documents d ON d.id = c.document_id
    WHERE c.tenant_id = ${input.tenantId}
      AND (${contentMatch})${documentFilter}
    LIMIT ${input.topK ?? 6}
  `);

  const faqResult = await db.execute(sql`
    SELECT id, question AS title, answer AS content, 0.3 AS score
    FROM faqs
    WHERE tenant_id = ${input.tenantId}
      AND is_active = true
      AND status = 'active'
      AND (${faqMatch})${faqFilter}
    LIMIT ${input.topK ?? 6}
  `);

  return [
    ...rows(result).map((row) => ({
      id: String(row.id),
      title: String(row.title),
      content: String(row.content),
      score: Number(row.score),
      kind: "document" as const,
    })),
    ...rows(faqResult).map((row) => ({
      id: String(row.id),
      title: `FAQ: ${String(row.title)}`,
      content: String(row.content),
      score: Number(row.score),
      kind: "faq" as const,
    })),
  ];
}

async function loadLearningExamples(input: {
  tenantId: string;
  agentId: string;
  limit: number;
}): Promise<{ input: string; idealOutput: string }[]> {
  return db
    .select({
      input: learningExamples.input,
      idealOutput: learningExamples.idealOutput,
    })
    .from(learningExamples)
    .where(
      and(
        eq(learningExamples.tenantId, input.tenantId),
        // Exemplos sem agente aplicam-se a todos os agentes do tenant.
        or(
          eq(learningExamples.agentId, input.agentId),
          isNull(learningExamples.agentId),
        ),
        eq(learningExamples.isActive, true),
      ),
    )
    .limit(input.limit);
}

async function hasEmbeddedLearningExamples(
  tenantId: string,
  agentId: string,
): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT EXISTS(
      SELECT 1 FROM learning_examples
      WHERE tenant_id = ${tenantId}
        AND (agent_id = ${agentId} OR agent_id IS NULL)
        AND is_active = true
        AND embedding IS NOT NULL
    ) AS present
  `);

  return Boolean(rows(result)[0]?.present);
}

export async function retrieveLearningExamples(input: {
  tenantId: string;
  agentId?: string | null;
  query: string;
  limit?: number;
}): Promise<{ input: string; idealOutput: string }[]> {
  const limit = input.limit ?? 3;
  if (!input.agentId) return [];

  if (!(await hasEmbeddedLearningExamples(input.tenantId, input.agentId))) {
    return loadLearningExamples({
      tenantId: input.tenantId,
      agentId: input.agentId,
      limit,
    });
  }

  let embedding: number[] | null = null;
  try {
    embedding = await ollamaEmbedOne(input.query);
  } catch {
    embedding = null;
  }

  if (!embedding) {
    return loadLearningExamples({
      tenantId: input.tenantId,
      agentId: input.agentId,
      limit,
    });
  }

  const result = await db.execute(sql`
    SELECT input, ideal_output
    FROM learning_examples
    WHERE tenant_id = ${input.tenantId}
      AND (agent_id = ${input.agentId} OR agent_id IS NULL)
      AND is_active = true
      AND embedding IS NOT NULL
    ORDER BY embedding <=> ${vectorLiteral(embedding)}::vector
    LIMIT ${limit}
  `);

  return rows(result).map((row) => ({
    input: String(row.input),
    idealOutput: String(row.ideal_output),
  }));
}

function rows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const maybe = result as { rows?: Record<string, unknown>[] };
  return maybe.rows ?? [];
}

export function chunkText(
  content: string,
  maxChars = 1800,
  overlap = 200,
): string[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxChars) return normalized ? [normalized] : [];

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const end = Math.min(start + maxChars, normalized.length);
    let slice = normalized.slice(start, end);
    if (end < normalized.length) {
      const lastBreak = Math.max(
        slice.lastIndexOf("\n\n"),
        slice.lastIndexOf(". "),
      );
      if (lastBreak > maxChars * 0.5) {
        slice = slice.slice(0, lastBreak + 1);
      }
    }
    const trimmed = slice.trim();
    if (trimmed) chunks.push(trimmed);
    if (end >= normalized.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export async function indexDocument(documentId: string): Promise<number> {
  const [document] = await db
    .select()
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.id, documentId))
    .limit(1);

  if (!document) throw new Error("Documento não encontrado");

  try {
    const chunks = chunkText(document.content);

    // Gera os embeddings antes de mexer nos chunks antigos para não perder
    // conteúdo indexado caso o modelo falhe a meio.
    const embeddings = chunks.length > 0 ? await ollamaEmbed(chunks) : [];

    await db.transaction(async (tx) => {
      await tx
        .delete(knowledgeChunks)
        .where(eq(knowledgeChunks.documentId, documentId));

      if (chunks.length > 0) {
        await tx.insert(knowledgeChunks).values(
          chunks.map((content, index) => ({
            tenantId: document.tenantId,
            documentId: document.id,
            chunkIndex: index,
            content,
            tokenCount: Math.ceil(content.length / 4),
            embedding: embeddings[index],
            metadata: {},
          })),
        );
      }
    });

    await db
      .update(knowledgeDocuments)
      .set({ status: "ready", error: null, updatedAt: new Date() })
      .where(eq(knowledgeDocuments.id, documentId));

    return chunks.length;
  } catch (error) {
    await db
      .update(knowledgeDocuments)
      .set({
        status: "failed",
        error: (error as Error).message,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocuments.id, documentId));
    throw error;
  }
}

export async function indexFaq(faqId: string): Promise<void> {
  const [faq] = await db.select().from(faqs).where(eq(faqs.id, faqId)).limit(1);
  if (!faq) return;
  const [embedding] = await ollamaEmbed([`${faq.question}\n${faq.answer}`]);
  await db
    .update(faqs)
    .set({ embedding, updatedAt: new Date() })
    .where(eq(faqs.id, faqId));
}

export async function indexLearningExample(exampleId: string): Promise<void> {
  const [example] = await db
    .select()
    .from(learningExamples)
    .where(eq(learningExamples.id, exampleId))
    .limit(1);
  if (!example) return;
  const [embedding] = await ollamaEmbed([example.input]);
  await db
    .update(learningExamples)
    .set({ embedding, updatedAt: new Date() })
    .where(eq(learningExamples.id, exampleId));
}

export async function reindexTenant(tenantId: string): Promise<{
  documents: number;
  faqs: number;
  examples: number;
}> {
  const docs = await db
    .select({ id: knowledgeDocuments.id })
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.tenantId, tenantId));

  for (const document of docs) {
    await indexDocument(document.id).catch(() => undefined);
  }

  const allFaqs = await db
    .select({ id: faqs.id })
    .from(faqs)
    .where(eq(faqs.tenantId, tenantId));
  for (const faq of allFaqs) {
    await indexFaq(faq.id).catch(() => undefined);
  }

  const allExamples = await db
    .select({ id: learningExamples.id })
    .from(learningExamples)
    .where(eq(learningExamples.tenantId, tenantId));
  for (const example of allExamples) {
    await indexLearningExample(example.id).catch(() => undefined);
  }

  return {
    documents: docs.length,
    faqs: allFaqs.length,
    examples: allExamples.length,
  };
}
