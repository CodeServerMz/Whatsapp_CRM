import {
  contacts,
  conversations,
  db,
  messages,
  playbookRuns,
  playbooks,
} from "@codezap/database";
import { and, desc, eq } from "drizzle-orm";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import type { EscalationJob } from "./escalation.js";
import { publishEvent } from "../lib/realtime.js";

type Playbook = typeof playbooks.$inferSelect;
type PlaybookRun = typeof playbookRuns.$inferSelect;
type Contact = typeof contacts.$inferSelect;

interface PlaybookStep {
  id?: string;
  type?: string;
  prompt?: string;
  message?: string;
  instruction?: string;
  description?: string;
  field?: string;
  options?: string[];
}

export interface PlaybookTurnContext {
  tenantId: string;
  conversationId: string;
  agentId: string;
  agentMode: string;
  messageBody: string;
  contact: Contact;
  conversationStatus: string;
  unreadCount: number;
}

export async function runPlaybookTurn(
  context: PlaybookTurnContext,
  matched: Playbook[],
): Promise<boolean> {
  const [active] = await db
    .select({ run: playbookRuns, playbook: playbooks })
    .from(playbookRuns)
    .innerJoin(playbooks, eq(playbooks.id, playbookRuns.playbookId))
    .where(
      and(
        eq(playbookRuns.conversationId, context.conversationId),
        eq(playbookRuns.status, "running"),
      ),
    )
    .orderBy(desc(playbookRuns.createdAt))
    .limit(1);

  if (active) {
    return advance(context, active.playbook, active.run);
  }

  for (const playbook of matched) {
    const [run] = await db
      .insert(playbookRuns)
      .values({
        tenantId: context.tenantId,
        playbookId: playbook.id,
        conversationId: context.conversationId,
        status: "running",
        currentStep: 0,
        state: {},
      })
      .returning();

    if (await advance(context, playbook, run)) return true;
  }

  return false;
}

async function advance(
  context: PlaybookTurnContext,
  playbook: Playbook,
  run: PlaybookRun,
): Promise<boolean> {
  const steps = getSteps(playbook);
  if (steps.length === 0) {
    await persistRun(run.id, 0, run.state, "completed");
    return false;
  }

  let stepIndex = Math.max(0, run.currentStep);
  let state = { ...(run.state ?? {}) };
  let handled = false;

  // Se o passo anterior era uma pergunta, a mensagem atual é a resposta.
  const awaitingKey =
    typeof state.__awaitingStep === "string" ? state.__awaitingStep : null;
  if (awaitingKey) {
    const answeredIndex = steps.findIndex(
      (candidate, index) => stepKey(candidate, index) === awaitingKey,
    );
    const answered = answeredIndex >= 0 ? steps[answeredIndex] : undefined;
    if (answered?.field) {
      state = { ...state, [answered.field]: context.messageBody };
    }
    delete state.__awaitingStep;
    stepIndex = Math.max(stepIndex, answeredIndex + 1);
    handled = true;
    await persistRun(
      run.id,
      stepIndex,
      state,
      stepIndex >= steps.length ? "completed" : "running",
    );
  }

  while (stepIndex < steps.length) {
    const step = steps[stepIndex];
    const type = (step.type ?? "message").toLowerCase();
    const text = getStepText(step);

    if (
      type === "question" ||
      type === "collect" ||
      type === "input" ||
      type === "field"
    ) {
      if (text) {
        // Envia a pergunta e fica à espera da resposta no próximo turno.
        await sendPlaybookMessage(context, playbook, step, text, stepIndex);
        handled = true;
        if (step.field) {
          state = { ...state, __awaitingStep: stepKey(step, stepIndex) };
          await persistRun(run.id, stepIndex, state, "running");
        } else {
          stepIndex += 1;
          await persistRun(
            run.id,
            stepIndex,
            state,
            stepIndex >= steps.length ? "completed" : "running",
          );
        }
        return true;
      }

      // Passo de captura sem pergunta: guarda já a mensagem atual.
      if (step.field) {
        state = { ...state, [step.field]: context.messageBody };
      }
      handled = true;
      stepIndex += 1;
      await persistRun(
        run.id,
        stepIndex,
        state,
        stepIndex >= steps.length ? "completed" : "running",
      );
      continue;
    }

    if (type === "handoff") {
      if (text) {
        await sendPlaybookMessage(context, playbook, step, text, stepIndex);
      }
      await persistRun(run.id, stepIndex + 1, state, "completed");
      await markHandoff(context, playbook);
      return true;
    }

    if (type === "end") {
      await persistRun(run.id, stepIndex + 1, state, "completed");
      return true;
    }

    if (text) {
      await sendPlaybookMessage(context, playbook, step, text, stepIndex);
      handled = true;
      stepIndex += 1;
      await persistRun(
        run.id,
        stepIndex,
        state,
        stepIndex >= steps.length ? "completed" : "running",
      );
      return true;
    }

    stepIndex += 1;
    await persistRun(
      run.id,
      stepIndex,
      state,
      stepIndex >= steps.length ? "completed" : "running",
    );
  }

  if (!handled) {
    await persistRun(run.id, stepIndex, state, "completed");
  }

  return handled;
}

function stepKey(step: PlaybookStep, index: number): string {
  return step.id ? `id:${step.id}` : `index:${index}`;
}

async function sendPlaybookMessage(
  context: PlaybookTurnContext,
  playbook: Playbook,
  step: PlaybookStep,
  text: string,
  stepIndex: number,
) {
  const autoSend = context.agentMode === "auto";
  const status = autoSend ? "queued" : "draft";

  const [outbound] = await db
    .insert(messages)
    .values({
      tenantId: context.tenantId,
      conversationId: context.conversationId,
      direction: "outbound",
      author: "bot",
      agentId: context.agentId,
      body: text,
      type: "text",
      status,
      aiMetadata: {
        source: "playbook",
        playbookId: playbook.id,
        playbookName: playbook.name,
        stepId: step.id ?? null,
        stepIndex,
        mode: context.agentMode,
      },
    })
    .returning();

  const [updated] = await db
    .update(conversations)
    .set({
      updatedAt: new Date(),
      ...(autoSend
        ? {
            unreadCount: 0,
            lastMessagePreview: text.slice(0, 160),
            lastMessageAt: new Date(),
          }
        : {}),
    })
    .where(eq(conversations.id, context.conversationId))
    .returning();

  await publishEvent(context.tenantId, "message.created", {
    message: outbound,
    conversation: updated,
    contact: context.contact,
  });
  if (updated) {
    await publishEvent(context.tenantId, "conversation.updated", {
      conversation: updated,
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

async function markHandoff(context: PlaybookTurnContext, playbook: Playbook) {
  const [updated] = await db
    .update(conversations)
    .set({ status: "pending", aiEnabled: false, updatedAt: new Date() })
    .where(eq(conversations.id, context.conversationId))
    .returning();

  await publishEvent(context.tenantId, "handoff.required", {
    conversationId: context.conversationId,
    reason: "playbook",
    playbookId: playbook.id,
  });
  if (updated) {
    await publishEvent(context.tenantId, "conversation.updated", {
      conversation: updated,
    });
  }

  const job: EscalationJob = {
    tenantId: context.tenantId,
    conversationId: context.conversationId,
    reason: "playbook",
    question: context.messageBody,
  };
  await enqueue(QUEUE_NAMES.escalationNotify, job, {
    jobId: `escalation-${context.conversationId}-playbook-${Date.now()}`,
  }).catch(() => undefined);
}

async function persistRun(
  runId: string,
  currentStep: number,
  state: Record<string, unknown>,
  status: "running" | "completed",
) {
  await db
    .update(playbookRuns)
    .set({ currentStep, state, status, updatedAt: new Date() })
    .where(eq(playbookRuns.id, runId));
}

function getSteps(playbook: Playbook): PlaybookStep[] {
  const definition = (playbook.definition ?? {}) as {
    steps?: PlaybookStep[];
  };
  return Array.isArray(definition.steps) ? definition.steps : [];
}

function getStepText(step: PlaybookStep): string {
  const value =
    step.prompt ?? step.message ?? step.instruction ?? step.description ?? "";
  return String(value).trim();
}
