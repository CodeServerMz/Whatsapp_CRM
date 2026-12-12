import {
  agentKnowledgeBases,
  agentPlaybooks,
  agents,
  automationRules,
  contacts,
  conversations,
  db,
  messages,
  playbooks,
  tenants,
} from "@codezap/database";
import {
  buildBatchedInboundMessage,
  generateReply,
  retrieveKnowledge,
  retrieveLearningExamples,
} from "@codezap/ai";
import type { RagSource } from "@codezap/shared";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import type { EscalationJob } from "./escalation.js";
import { publishEvent } from "../lib/realtime.js";
import { downloadInboundMedia } from "../lib/media.js";
import { runPlaybookTurn } from "./playbook-engine.js";
import { isWithinBusinessHours } from "../lib/business-hours.js";
import { sendAutoMessage } from "../lib/auto-message.js";

interface InboundJob {
  messageId: string;
}

export interface ProcessInboundOptions {
  /** Número da tentativa atual (1 = primeira). */
  attempt?: number;
  /** Total de tentativas configuradas no BullMQ. */
  maxAttempts?: number;
}

interface InboundBatchItem {
  id: string;
  body: string;
  type: string;
  mediaMime: string | null;
  mediaFilename: string | null;
  rawPayload: Record<string, unknown> | null;
  createdAt: Date;
}

type Playbook = typeof playbooks.$inferSelect;

/**
 * Processa uma mensagem inbound.
 *
 * Em vez de responder a cada mensagem isoladamente, reivindica de forma atómica
 * todas as mensagens ainda não processadas da mesma conversa. Assim, quando o
 * cliente envia várias mensagens seguidas, a IA recebe-as juntas e responde
 * uma única vez — e nenhuma mensagem fica por tratar.
 */
export async function processInbound(
  job: InboundJob,
  options: ProcessInboundOptions = {},
): Promise<void> {
  const [anchor] = await db
    .select({
      conversationId: messages.conversationId,
      tenantId: messages.tenantId,
    })
    .from(messages)
    .where(eq(messages.id, job.messageId))
    .limit(1);

  if (!anchor) return;

  if ((options.attempt ?? 1) > 1) {
    // A tentativa anterior pode ter morrido a meio (ex.: processo morto) e
    // deixado leases presos. Limpamos os leases órfãos desta conversa antes de
    // voltar a reivindicar o lote.
    await resetInboundLease(anchor.tenantId, anchor.conversationId);
  }

  const batch = await claimInboundBatch(anchor.tenantId, anchor.conversationId);
  // Outro job já tratou deste lote (ou não há nada por tratar).
  if (batch.length === 0) return;

  const ids = batch.map((item) => item.id);

  try {
    await runInboundBatch(anchor.tenantId, anchor.conversationId, batch);
    // Só marcamos como processadas depois de o trabalho terminar com sucesso.
    // Se o worker morrer a meio, o lease expira e outro job recupera o lote.
    await markInboundProcessed(ids);
  } catch (error) {
    const isFinalAttempt =
      (options.attempt ?? 1) >= (options.maxAttempts ?? 1);
    if (isFinalAttempt) {
      // Esgotámos as tentativas: encaminhamos para um humano e fechamos o lote
      // para não ficar em ciclo infinito.
      await markPending(anchor.tenantId, anchor.conversationId, "erro_ia", {
        question: buildBatchedInboundMessage(batch),
        messageId: batch[batch.length - 1]?.id,
      }).catch(() => undefined);
      await markInboundProcessed(ids);
    } else {
      // Libertamos o lease para o BullMQ reprocessar.
      await releaseInboundLease(ids);
    }
    throw error;
  }
}

/**
 * Reivindica atomicamente as mensagens inbound ainda não processadas da
 * conversa, aplicando um lease (`processing_at`). `SKIP LOCKED` garante que
 * dois workers concorrentes não apanham as mesmas mensagens e o lease permite
 * recuperar lotes cujo worker morreu a meio.
 */
async function claimInboundBatch(
  tenantId: string,
  conversationId: string,
): Promise<InboundBatchItem[]> {
  const maxBatch = Math.min(
    Math.max(Number(process.env.INBOUND_BATCH_MAX ?? 20), 1),
    50,
  );
  const leaseSeconds = inboundLeaseSeconds();
  const result = await db.execute(sql`
    WITH batch AS (
      SELECT id
      FROM messages
      WHERE tenant_id = ${tenantId}
        AND conversation_id = ${conversationId}
        AND direction = 'inbound'
        AND processed_at IS NULL
        AND (
          processing_at IS NULL
          OR processing_at < now() - (${leaseSeconds} * interval '1 second')
        )
      ORDER BY created_at ASC
      LIMIT ${maxBatch}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE messages m
    SET processing_at = now(), updated_at = now()
    FROM batch
    WHERE m.id = batch.id
    RETURNING m.id, m.body, m.type, m.media_mime, m.media_filename,
              m.raw_payload, m.created_at
  `);

  return rows(result).map((row) => ({
    id: String(row.id),
    body: String(row.body ?? ""),
    type: String(row.type ?? "text"),
    mediaMime: row.media_mime ? String(row.media_mime) : null,
    mediaFilename: row.media_filename ? String(row.media_filename) : null,
    rawPayload:
      (row.raw_payload as Record<string, unknown> | null | undefined) ?? null,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at
        : new Date(String(row.created_at)),
  }));
}

function inboundLeaseSeconds(): number {
  const raw = Number(process.env.INBOUND_LEASE_SECONDS ?? 300);
  return Number.isFinite(raw) ? Math.min(Math.max(raw, 30), 3600) : 300;
}

/** Conclui o lote: marca como processado e liberta o lease. */
async function markInboundProcessed(messageIds: string[]): Promise<void> {
  if (messageIds.length === 0) return;
  await db
    .update(messages)
    .set({ processedAt: new Date(), processingAt: null })
    .where(inArray(messages.id, messageIds));
}

/** Devolve o lote à fila sem o marcar como processado. */
async function releaseInboundLease(messageIds: string[]): Promise<void> {
  if (messageIds.length === 0) return;
  await db
    .update(messages)
    .set({ processingAt: null })
    .where(inArray(messages.id, messageIds));
}

/** Limpa leases órfãos de mensagens ainda não processadas da conversa. */
async function resetInboundLease(
  tenantId: string,
  conversationId: string,
): Promise<void> {
  await db
    .update(messages)
    .set({ processingAt: null })
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, conversationId),
        eq(messages.direction, "inbound"),
        isNull(messages.processedAt),
      ),
    );
}

async function runInboundBatch(
  tenantId: string,
  conversationId: string,
  batch: InboundBatchItem[],
): Promise<void> {
  await handleInboundBatch(tenantId, conversationId, batch);
}

async function handleInboundBatch(
  tenantId: string,
  conversationId: string,
  batch: InboundBatchItem[],
): Promise<void> {
  const [row] = await db
    .select({
      conversation: conversations,
      contact: contacts,
      tenant: tenants,
    })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(tenants, eq(tenants.id, conversations.tenantId))
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.tenantId, tenantId),
      ),
    )
    .limit(1);

  if (!row) return;

  const { conversation, contact, tenant } = row;

  if (!conversation.aiEnabled) return;
  if (conversation.botPausedUntil && conversation.botPausedUntil > new Date()) {
    return;
  }
  if (contact.optOut) return;

  const settings = (tenant.settings ?? {}) as Record<string, unknown>;

  // 1) Regras de automação (palavra-chave/etiqueta): podem responder,
  //    atribuir, etiquetar ou pausar a IA antes de qualquer resposta gerada.
  const handledByAutomation = await runAutomationRules({
    tenantId,
    conversation,
    contact,
    message: buildBatchedInboundMessage(batch),
  });
  if (handledByAutomation) return;

  // 2) Fora do horário de atendimento: envia o aviso configurado (respeitando
  //    o intervalo mínimo por conversa) e não deixa a IA responder.
  if (!isWithinBusinessHours(settings)) {
    await replyOutsideHours({
      tenantId,
      conversation,
      contact,
      settings,
    });
    return;
  }

  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.tenantId, tenantId), eq(agents.status, "active")))
    .orderBy(desc(agents.isDefault), desc(agents.version))
    .limit(1);

  const aiInput = buildBatchedInboundMessage(batch);

  if (!agent) {
    await markPending(tenantId, conversationId, "sem_agente_ativo", {
      question: aiInput,
      messageId: batch[batch.length - 1]?.id,
    });
    return;
  }
  const multiMessage = batch.length > 1;

  const activePlaybooks = await loadActivePlaybooks(agent.id);
  const matchedPlaybooks = activePlaybooks.filter((playbook) =>
    matchesPlaybook(playbook, aiInput),
  );
  const handledByPlaybook = await runPlaybookTurn(
    {
      tenantId,
      conversationId,
      agentId: agent.id,
      agentMode: agent.mode,
      messageBody: aiInput,
      contact,
      conversationStatus: conversation.status,
      unreadCount: conversation.unreadCount,
    },
    matchedPlaybooks,
  );
  if (handledByPlaybook) return;

  // Idempotência: se uma tentativa anterior já gerou a resposta para este lote
  // (mas falhou antes de marcar o lote como processado), reaproveita-a em vez
  // de gerar (e potencialmente enviar) uma segunda resposta.
  const anchorId = batch[0]!.id;
  const [existingReply] = await db
    .select({ id: messages.id, status: messages.status })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, conversation.id),
        eq(messages.direction, "outbound"),
        sql`${messages.aiMetadata} -> 'batchMessageIds' @> ${JSON.stringify([anchorId])}::jsonb`,
      ),
    )
    .limit(1);
  if (existingReply) {
    if (existingReply.status === "queued") {
      await enqueue(
        QUEUE_NAMES.outbound,
        { messageId: existingReply.id },
        { jobId: `outbound-${existingReply.id}` },
      );
    }
    return;
  }

  const kbLinks = await db
    .select({ knowledgeBaseId: agentKnowledgeBases.knowledgeBaseId })
    .from(agentKnowledgeBases)
    .where(eq(agentKnowledgeBases.agentId, agent.id));

  const examples = await retrieveLearningExamples({
    tenantId,
    agentId: agent.id,
    query: aiInput || "olá",
  }).catch((error) => {
    console.warn("[inbound] Falha a obter exemplos:", (error as Error).message);
    return [];
  });

  const sources = await retrieveKnowledge({
    tenantId,
    agentId: agent.id,
    knowledgeBaseIds: kbLinks.map((link) => link.knowledgeBaseId),
    query: aiInput || "olá",
  }).catch((error) => {
    console.warn("[inbound] Falha a obter RAG:", (error as Error).message);
    return [] as RagSource[];
  });

  const history = await loadHistory(
    conversation.id,
    batch.map((item) => item.id),
  );

  let mediaUrl: string | null = null;
  for (const item of batch) {
    const downloaded = await downloadInboundMedia({
      messageId: item.id,
      mediaUrl: (item.rawPayload as any)?.media?.url ?? null,
      mimetype: item.mediaMime,
      filename: item.mediaFilename,
    });
    if (!downloaded) continue;

    mediaUrl = downloaded;
    const [updatedMessage] = await db
      .update(messages)
      .set({ mediaUrl: downloaded, updatedAt: new Date() })
      .where(eq(messages.id, item.id))
      .returning();
    if (updatedMessage) {
      await publishEvent(tenantId, "message.updated", {
        message: updatedMessage,
      });
    }
  }

  let result;
  try {
    result = await generateReply({
      agent: {
        name: agent.name,
        systemPrompt: agent.systemPrompt,
        persona: agent.persona,
        handoffRules: agent.handoffRules,
        guardrails: agent.guardrails,
        model: agent.model,
        temperature: agent.temperature,
        maxTokens: agent.maxTokens,
      },
      companyName: tenant.name,
      message: aiInput,
      history,
      sources,
      examples,
      playbookContext: buildPlaybookContext(matchedPlaybooks),
      multiMessage,
    });
  } catch (error) {
    console.error(
      "[inbound] Erro ao gerar resposta:",
      (error as Error).message,
    );
    throw error;
  }

  const body =
    result.reply?.trim() ||
    "Vou encaminhar a tua mensagem para um colega humano. Um momento, por favor.";

  const autoSend = agent.mode === "auto" && !result.handoff;
  const status = autoSend ? "queued" : "draft";

  const [outbound] = await db
    .insert(messages)
    .values({
      tenantId,
      conversationId: conversation.id,
      direction: "outbound",
      author: "bot",
      agentId: agent.id,
      body,
      type: "text",
      status,
      aiMetadata: {
        confidence: result.confidence,
        intent: result.intent,
        handoff: result.handoff,
        usedSources: result.usedSources,
        model: result.model,
        latencyMs: result.latencyMs,
        mode: agent.mode,
        playbookIds: matchedPlaybooks.map((playbook) => playbook.id),
        mediaUrl: mediaUrl ?? null,
        batchSize: batch.length,
        batchMessageIds: batch.map((item) => item.id),
      },
    })
    .returning();

  const [updatedConversation] = await db
    .update(conversations)
    .set({
      status: result.handoff ? "pending" : conversation.status,
      unreadCount: autoSend ? 0 : conversation.unreadCount,
      updatedAt: new Date(),
      ...(autoSend
        ? {
            lastMessagePreview: body.slice(0, 160),
            lastMessageAt: new Date(),
          }
        : {}),
    })
    .where(eq(conversations.id, conversation.id))
    .returning();

  await publishEvent(tenantId, "message.created", {
    message: outbound,
    conversation: updatedConversation,
    contact,
  });
  await publishEvent(tenantId, "conversation.updated", {
    conversation: updatedConversation,
  });

  if (result.handoff) {
    await publishEvent(tenantId, "handoff.required", {
      conversationId: conversation.id,
      reason: "ia",
      confidence: result.confidence,
    });
    // Escala para um humano da equipa (WhatsApp prioritário).
    const job: EscalationJob = {
      tenantId,
      conversationId: conversation.id,
      reason: "ia",
      question: aiInput,
      messageId: batch[batch.length - 1]?.id,
    };
    await enqueue(QUEUE_NAMES.escalationNotify, job, {
      jobId: `escalation-${conversation.id}-ia-${batch[batch.length - 1]?.id ?? "na"}`,
    }).catch((err) => {
      console.warn("[inbound] Falha ao enfileirar escalação:", (err as Error).message);
    });
  }

  if (autoSend) {
    await enqueue(
      QUEUE_NAMES.outbound,
      { messageId: outbound.id },
      { jobId: `outbound-${outbound.id}` },
    );
  }
}

async function markPending(
  tenantId: string,
  conversationId: string,
  reason: string,
  extra?: { question?: string; messageId?: string },
) {
  const [updated] = await db
    .update(conversations)
    .set({ status: "pending", updatedAt: new Date() })
    .where(eq(conversations.id, conversationId))
    .returning();

  await publishEvent(tenantId, "handoff.required", {
    conversationId,
    reason,
  });
  if (updated) {
    await publishEvent(tenantId, "conversation.updated", {
      conversation: updated,
    });
  }

  // Notifica um utilizador da equipa (WhatsApp prioritário) para apoiar.
  const job: EscalationJob = {
    tenantId,
    conversationId,
    reason,
    question: extra?.question,
    messageId: extra?.messageId,
  };
  await enqueue(QUEUE_NAMES.escalationNotify, job, {
    jobId: `escalation-${conversationId}-${reason}-${extra?.messageId ?? "na"}`,
  }).catch((err) => {
    console.warn("[inbound] Falha ao enfileirar escalação:", (err as Error).message);
  });
}

interface AutomationContext {
  tenantId: string;
  conversation: typeof conversations.$inferSelect;
  contact: typeof contacts.$inferSelect;
  message: string;
}

export function matchesAutomationRule(
  rule: Pick<
    typeof automationRules.$inferSelect,
    "triggerType" | "keywords" | "tag"
  >,
  messageLower: string,
  conversationTags: Set<string>,
): boolean {
  if (rule.triggerType === "keyword") {
    const keywords = rule.keywords
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length === 0) return false;
    const normalized = messageLower.toLowerCase();
    return keywords.some((keyword) => normalized.includes(keyword));
  }
  if (rule.triggerType === "tag") {
    return !!rule.tag && conversationTags.has(rule.tag.toLowerCase());
  }
  return false;
}

/**
 * Avalia as regras ativas por prioridade e aplica as ações combinadas.
 * Devolve `true` quando a IA deve parar (resposta enviada ou regra que a pausa).
 */
async function runAutomationRules(
  context: AutomationContext,
): Promise<boolean> {
  const rules = await db
    .select()
    .from(automationRules)
    .where(
      and(
        eq(automationRules.tenantId, context.tenantId),
        eq(automationRules.enabled, true),
      ),
    )
    .orderBy(desc(automationRules.priority), asc(automationRules.createdAt));

  if (rules.length === 0) return false;

  const messageLower = context.message.toLowerCase();
  const currentTags = context.conversation.tags ?? [];
  const tagKeys = new Set(currentTags.map((tag) => tag.toLowerCase()));
  const state = { ...(context.conversation.automationState ?? {}) };
  const now = new Date();
  const nowMs = now.getTime();

  const matched = rules.filter((rule) => {
    if (!matchesAutomationRule(rule, messageLower, tagKeys)) return false;
    const lastRun = state[rule.id];
    if (rule.cooldownMinutes > 0 && lastRun) {
      const lastMs = Date.parse(lastRun);
      if (Number.isFinite(lastMs) && nowMs - lastMs < rule.cooldownMinutes * 60_000) {
        return false;
      }
    }
    return true;
  });

  if (matched.length === 0) return false;

  let replyBody: string | null = null;
  let replyRule: (typeof matched)[number] | null = null;
  let pauseAi = false;
  let assignedUserId = context.conversation.assignedUserId;
  let assignChanged = false;
  const nextTags = [...currentTags];
  const nextTagKeys = new Set(tagKeys);

  for (const rule of matched) {
    state[rule.id] = now.toISOString();

    if (rule.replyBody?.trim() && !replyBody) {
      replyBody = rule.replyBody.trim();
      replyRule = rule;
    }
    if (rule.assignUserId) {
      assignedUserId = rule.assignUserId;
      assignChanged = true;
    }
    for (const rawTag of rule.addTags ?? []) {
      const tag = rawTag.trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (nextTagKeys.has(key) || nextTags.length >= 12) continue;
      nextTagKeys.add(key);
      nextTags.push(tag);
    }
    if (rule.pauseAi) pauseAi = true;
  }

  const [updated] = await db
    .update(conversations)
    .set({
      automationState: state,
      ...(assignChanged ? { assignedUserId } : {}),
      tags: nextTags,
      updatedAt: now,
    })
    .where(eq(conversations.id, context.conversation.id))
    .returning();

  if (assignChanged || nextTags.length !== currentTags.length) {
    await publishEvent(context.tenantId, "conversation.updated", {
      conversation: updated,
    });
  }

  if (replyBody && replyRule) {
    await sendAutoMessage({
      tenantId: context.tenantId,
      conversation: updated ?? context.conversation,
      contact: context.contact,
      body: replyBody,
      metadata: {
        type: "automation",
        automationRuleId: replyRule.id,
        automationRuleName: replyRule.name,
        triggerType: replyRule.triggerType,
      },
    });
    return true;
  }

  return pauseAi;
}

/**
 * Envia o aviso de fora de horas, no máximo uma vez por conversa dentro do
 * intervalo configurado. A IA não responde fora do horário de atendimento.
 */
async function replyOutsideHours(input: {
  tenantId: string;
  conversation: typeof conversations.$inferSelect;
  contact: typeof contacts.$inferSelect;
  settings: Record<string, unknown>;
}): Promise<void> {
  const message =
    typeof input.settings.outsideHoursMessage === "string"
      ? input.settings.outsideHoursMessage.trim()
      : "";
  if (!message) return;

  const rawCooldown = Number(input.settings.outsideHoursCooldownMinutes);
  const cooldownMinutes =
    Number.isFinite(rawCooldown) && rawCooldown >= 0 ? rawCooldown : 120;
  const state = { ...(input.conversation.automationState ?? {}) };
  const lastRun = state.__outside_hours;
  const now = new Date();
  if (lastRun) {
    const lastMs = Date.parse(lastRun);
    if (
      Number.isFinite(lastMs) &&
      now.getTime() - lastMs < cooldownMinutes * 60_000
    ) {
      return;
    }
  }

  state.__outside_hours = now.toISOString();
  const [updated] = await db
    .update(conversations)
    .set({ automationState: state, updatedAt: now })
    .where(eq(conversations.id, input.conversation.id))
    .returning();

  await sendAutoMessage({
    tenantId: input.tenantId,
    conversation: updated ?? input.conversation,
    contact: input.contact,
    body: message,
    metadata: {
      type: "outside_hours",
      cooldownMinutes,
    },
  });
}

async function loadHistory(
  conversationId: string,
  excludeMessageIds: string[],
) {
  const historyRows = await db
    .select({
      direction: messages.direction,
      body: messages.body,
      type: messages.type,
      status: messages.status,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        excludeMessageIds.length > 0
          ? notInArray(messages.id, excludeMessageIds)
          : undefined,
        ne(messages.status, "draft"),
        ne(messages.status, "failed"),
        ne(messages.status, "cancelled"),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(Number(process.env.AI_MAX_HISTORY ?? 12));

  return historyRows
    .reverse()
    .filter((item) => item.body?.trim() && item.type === "text")
    .map((item) => ({
      role:
        item.direction === "inbound"
          ? ("user" as const)
          : ("assistant" as const),
      content: item.body,
    }));
}

async function loadActivePlaybooks(agentId: string): Promise<Playbook[]> {
  const links = await db
    .select({ playbookId: agentPlaybooks.playbookId })
    .from(agentPlaybooks)
    .where(eq(agentPlaybooks.agentId, agentId));

  if (links.length === 0) return [];

  return db
    .select()
    .from(playbooks)
    .where(
      and(
        inArray(
          playbooks.id,
          links.map((link) => link.playbookId),
        ),
        eq(playbooks.status, "active"),
      ),
    );
}

function matchesPlaybook(playbook: Playbook, message: string): boolean {
  if (playbook.status !== "active") return false;
  if (playbook.triggerType === "manual") return false;

  if (
    playbook.triggerType === "keyword" ||
    playbook.triggerType === "intent"
  ) {
    const keywords = playbook.triggerValue
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length === 0) {
      return playbook.triggerType === "keyword";
    }
    const normalized = message.toLowerCase();
    return keywords.some((keyword) => normalized.includes(keyword));
  }

  return false;
}

function buildPlaybookContext(playbooks: Playbook[]): string | null {
  if (playbooks.length === 0) return null;
  return playbooks
    .map((playbook) => {
      const definition = (playbook.definition ?? {}) as {
        steps?: Array<Record<string, unknown>>;
      };
      const steps = Array.isArray(definition.steps) ? definition.steps : [];
      const stepLines = steps
        .map((step, index) => {
          const text =
            step.instruction ?? step.message ?? step.prompt ?? step.description;
          return text ? `${index + 1}. ${String(text)}` : null;
        })
        .filter(Boolean)
        .join("\n");
      return `## ${playbook.name}\n${playbook.description ?? ""}\n${stepLines}`.trim();
    })
    .join("\n\n");
}

function rows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const maybe = result as { rows?: Record<string, unknown>[] };
  return maybe.rows ?? [];
}
