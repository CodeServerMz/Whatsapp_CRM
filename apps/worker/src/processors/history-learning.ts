import { eq, sql } from "drizzle-orm";
import { db, faqs } from "@codezap/database";
import {
  selectHistoryPairs,
  type HistoryPairCandidate,
} from "@codezap/ai";

export interface LearnHistoryJob {
  tenantId: string;
  agentId: string;
  knowledgeBaseId: string;
  maxPairs?: number;
}

const MAX_QUESTION_CHARS = 1000;
const MAX_ANSWER_CHARS = 8000;

function rows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const maybe = result as { rows?: Record<string, unknown>[] };
  return maybe.rows ?? [];
}

export async function processLearnHistory(job: LearnHistoryJob): Promise<void> {
  const maxPairs = Math.min(Math.max(job.maxPairs ?? 200, 1), 1000);

  // Agrupa cada pergunta do cliente (uma ou mais mensagens seguidas) com a
  // resposta dada pelo humano. Mensagens do bot ficam de fora para a IA não
  // aprender com as próprias respostas.
  const result = await db.execute(sql`
    WITH ordered AS (
      SELECT
        m.id,
        m.conversation_id,
        m.direction,
        m.author,
        m.body,
        m.type,
        m.created_at,
        LAG(m.direction) OVER (
          PARTITION BY m.conversation_id ORDER BY m.created_at, m.id
        ) AS prev_direction
      FROM messages m
      WHERE m.tenant_id = ${job.tenantId}
    ),
    base AS (
      SELECT
        o.*,
        SUM(
          CASE
            WHEN o.direction = 'inbound'
              AND (o.prev_direction IS NULL OR o.prev_direction <> 'inbound')
            THEN 1
            ELSE 0
          END
        ) OVER (
          PARTITION BY o.conversation_id
          ORDER BY o.created_at, o.id
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) AS turn_no
      FROM ordered o
    ),
    turns AS (
      SELECT
        b.conversation_id,
        b.turn_no,
        (array_agg(b.id ORDER BY b.created_at)
          FILTER (WHERE b.direction = 'inbound'))[1] AS question_message_id,
        string_agg(b.body, E'\n' ORDER BY b.created_at)
          FILTER (
            WHERE b.direction = 'inbound'
              AND b.type = 'text'
              AND length(btrim(b.body)) > 0
          ) AS question,
        string_agg(b.body, E'\n' ORDER BY b.created_at)
          FILTER (
            WHERE b.direction = 'outbound'
              AND b.author = 'agent'
              AND b.type = 'text'
              AND length(btrim(b.body)) > 0
          ) AS answer,
        min(b.created_at) FILTER (WHERE b.direction = 'inbound') AS asked_at,
        max(b.created_at) FILTER (
          WHERE b.direction = 'outbound' AND b.author = 'agent'
        ) AS answered_at
      FROM base b
      GROUP BY b.conversation_id, b.turn_no
    )
    SELECT
      t.conversation_id,
      t.question_message_id,
      t.question,
      t.answer,
      t.asked_at,
      t.answered_at
    FROM turns t
    JOIN conversations c ON c.id = t.conversation_id
    JOIN contacts ct ON ct.id = c.contact_id
    WHERE t.question IS NOT NULL
      AND t.answer IS NOT NULL
      AND t.asked_at IS NOT NULL
      AND t.answered_at IS NOT NULL
      AND t.answered_at - t.asked_at <= interval '6 hours'
      AND ct.waha_chat_id NOT LIKE '%@g.us'
    ORDER BY t.asked_at DESC
    LIMIT ${maxPairs * 5}
  `);

  const candidateRows = rows(result);
  const candidates: HistoryPairCandidate[] = candidateRows.map((row) => ({
    conversationId: String(row.conversation_id),
    questionMessageId: row.question_message_id
      ? String(row.question_message_id)
      : null,
    question: String(row.question ?? "").trim(),
    answer: String(row.answer ?? "").trim(),
    askedAt: row.asked_at as Date,
    answeredAt: row.answered_at as Date,
  }));

  const existing = await db
    .select({ question: faqs.question })
    .from(faqs)
    .where(eq(faqs.tenantId, job.tenantId));

  const pairs = selectHistoryPairs(
    candidates,
    existing.map((row) => row.question),
    maxPairs,
  );

  if (pairs.length === 0) {
    console.log(
      `[learn] Nenhum par novo encontrado (${candidateRows.length} candidatos analisados)`,
    );
    return;
  }

  await db.insert(faqs).values(
    pairs.map((pair) => ({
      tenantId: job.tenantId,
      knowledgeBaseId: job.knowledgeBaseId,
      agentId: job.agentId,
      question: pair.question.slice(0, MAX_QUESTION_CHARS),
      answer: pair.answer.slice(0, MAX_ANSWER_CHARS),
      status: "pending",
      source: "history",
      isActive: false,
      conversationId: pair.conversationId,
      sourceMessageId: pair.questionMessageId,
    })),
  );

  console.log(
    `[learn] ${pairs.length} sugestões pendentes criadas (${candidateRows.length} candidatos analisados)`,
  );
}
