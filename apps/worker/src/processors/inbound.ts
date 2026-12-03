import {
  agentKnowledgeBases,
  agentPlaybooks,
  agents,
  contacts,
  conversations,
  db,
  messages,
  playbooks,
  tenants,
  whatsappSessions,
} from "@codezap/database";
import {
  generateReply,
  retrieveKnowledge,
  retrieveLearningExamples,
} from "@codezap/ai";
import type { RagSource } from "@codezap/shared";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";
import { downloadInboundMedia } from "../lib/media.js";
import { runPlaybookTurn } from "./playbook-engine.js";

interface InboundJob {
  messageId: string;
}

type Playbook = typeof playbooks.$inferSelect;

export async function processInbound(job: InboundJob): Promise<void> {
  const [row] = await db
    .select({
      message: messages,
      conversation: conversations,
      contact: contacts,
      session: whatsappSessions,
      tenant: tenants,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .innerJoin(
      whatsappSessions,
      eq(whatsappSessions.id, conversations.sessionId),
    )
    .innerJoin(tenants, eq(tenants.id, messages.tenantId))
    .where(
      and(eq(messages.id, job.messageId), eq(messages.direction, "inbound")),
    )
    .limit(1);

  if (!row) return;

  const { message, conversation, contact, tenant } = row;

  if (!conversation.aiEnabled) return;
  if (conversation.botPausedUntil && conversation.botPausedUntil > new Date()) {
    return;
  }
  if (contact.optOut) return;

  const [agent] = await db
    .select()
    .from(agents)
    .where(
      and(eq(agents.tenantId, message.tenantId), eq(agents.status, "active")),
    )
    .orderBy(desc(agents.isDefault), desc(agents.version))
    .limit(1);

  if (!agent) {
    await markPending(message.tenantId, conversation.id, "sem_agente_ativo");
    return;
  }

  const activePlaybooks = await loadActivePlaybooks(agent.id);
  const matchedPlaybooks = activePlaybooks.filter((playbook) =>
    matchesPlaybook(playbook, message.body),
  );
  const handledByPlaybook = await runPlaybookTurn(
    {
      tenantId: message.tenantId,
      conversationId: conversation.id,
      agentId: agent.id,
      agentMode: agent.mode,
      messageBody: message.body,
      contact,
      conversationStatus: conversation.status,
      unreadCount: conversation.unreadCount,
    },
    matchedPlaybooks,
  );
  if (handledByPlaybook) return;

  const kbLinks = await db
    .select({ knowledgeBaseId: agentKnowledgeBases.knowledgeBaseId })
    .from(agentKnowledgeBases)
    .where(eq(agentKnowledgeBases.agentId, agent.id));

  const examples = await retrieveLearningExamples({
    tenantId: message.tenantId,
    agentId: agent.id,
    query: message.body || "olá",
  }).catch((error) => {
    console.warn("[inbound] Falha a obter exemplos:", (error as Error).message);
    return [];
  });

  const sources = await retrieveKnowledge({
    tenantId: message.tenantId,
    agentId: agent.id,
    knowledgeBaseIds: kbLinks.map((link) => link.knowledgeBaseId),
    query: message.body || "olá",
  }).catch((error) => {
    console.warn("[inbound] Falha a obter RAG:", (error as Error).message);
    return [] as RagSource[];
  });

  const history = await loadHistory(conversation.id, message.id);

  const mediaUrl = await downloadInboundMedia({
    messageId: message.id,
    mediaUrl: (message.rawPayload as any)?.media?.url ?? null,
    mimetype: message.mediaMime,
    filename: message.mediaFilename,
  });
  if (mediaUrl) {
    const [updatedMessage] = await db
      .update(messages)
      .set({ mediaUrl, updatedAt: new Date() })
      .where(eq(messages.id, message.id))
      .returning();
    await publishEvent(message.tenantId, "message.updated", {
      message: updatedMessage,
    });
  }

  // Start a run before generating so the UI can show the active playbook.

  const aiInput = buildUserMessage(message.type, message.body);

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
    });
  } catch (error) {
    console.error("[inbound] Erro ao gerar resposta:", (error as Error).message);
    await markPending(message.tenantId, conversation.id, "erro_ia");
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
      tenantId: message.tenantId,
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

  await publishEvent(message.tenantId, "message.created", {
    message: outbound,
    conversation: updatedConversation,
    contact,
  });
  await publishEvent(message.tenantId, "conversation.updated", {
    conversation: updatedConversation,
  });

  if (result.handoff) {
    await publishEvent(message.tenantId, "handoff.required", {
      conversationId: conversation.id,
      reason: "ia",
      confidence: result.confidence,
    });
  }

  if (autoSend) {
    await enqueue(QUEUE_NAMES.outbound, { messageId: outbound.id });
  }
}

async function markPending(
  tenantId: string,
  conversationId: string,
  reason: string,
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
}

async function loadHistory(conversationId: string, currentMessageId: string) {
  const rows = await db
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
        ne(messages.id, currentMessageId),
        ne(messages.status, "draft"),
        ne(messages.status, "failed"),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(12);

  return rows
    .reverse()
    .filter((item) => item.body?.trim() && item.type === "text")
    .map((item) => ({
      role: item.direction === "inbound" ? ("user" as const) : ("assistant" as const),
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

function buildUserMessage(type: string, body: string): string {
  if (body?.trim()) return body;
  if (type === "audio") {
    return "[O cliente enviou um áudio. Não é possível transcrever neste momento. Pede gentilmente para escrever a mensagem por texto.]";
  }
  if (type === "image") {
    return "[O cliente enviou uma imagem sem legenda.]";
  }
  if (type === "document") {
    return "[O cliente enviou um documento sem legenda.]";
  }
  return "[O cliente enviou uma mensagem sem texto.]";
}
