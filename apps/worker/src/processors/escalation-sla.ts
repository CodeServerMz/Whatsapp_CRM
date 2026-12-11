import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  contacts,
  conversations,
  db,
  escalationRequests,
  tenants,
  users,
} from "@codezap/database";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import {
  clampMinutes,
  sendEscalationNotification,
  type TenantSettings,
} from "./escalation.js";

export interface EscalationSlaJob {
  tenantId: string;
  escalationId: string;
  stage: "reminder" | "second";
  /** Identifica o ciclo de notificação; jobs antigos são ignorados. */
  notifiedAt: string;
}

type SlaTarget = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: string;
};

/**
 * SLA em cascata: lembra o responsável e, se continuar sem resposta, avisa um
 * segundo responsável (ou owner/admin ativo como fallback). Tudo fica
 * registado no pedido para análise posterior.
 */
export async function processEscalationSla(job: EscalationSlaJob): Promise<void> {
  const [escalation] = await db
    .select()
    .from(escalationRequests)
    .where(
      and(
        eq(escalationRequests.id, job.escalationId),
        eq(escalationRequests.tenantId, job.tenantId),
      ),
    )
    .limit(1);
  if (!escalation) return;
  if (
    escalation.status === "answered" ||
    escalation.status === "cancelled" ||
    escalation.status === "failed" ||
    escalation.status === "skipped"
  ) {
    return;
  }

  const notifiedAt = escalation.notifiedAt;
  if (!notifiedAt) return;
  // Reenvios criam um novo ciclo; o job antigo deixa de ser válido.
  if (notifiedAt.toISOString() !== job.notifiedAt) return;

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, job.tenantId))
    .limit(1);
  if (!tenant) return;

  const settings = (tenant.settings ?? {}) as TenantSettings;
  if (!settings.escalationEnabled || !settings.escalationSlaEnabled) return;

  // Se um agente assumiu o pedido no CRM, os lembretes ficam em pausa até
  // haver resposta ou um reenvio explícito (que inicia um novo ciclo).
  const pausedAt = (escalation.metadata as { slaPausedAt?: string } | null)
    ?.slaPausedAt;
  if (pausedAt && new Date(pausedAt).getTime() >= notifiedAt.getTime()) return;

  const [primary] = escalation.assignedUserId
    ? await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, escalation.assignedUserId),
            eq(users.tenantId, job.tenantId),
          ),
        )
        .limit(1)
    : [];

  const [row] = await db
    .select({ conversation: conversations, contact: contacts })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(
      and(
        eq(conversations.id, escalation.conversationId),
        eq(conversations.tenantId, job.tenantId),
      ),
    )
    .limit(1);
  if (!row) return;

  const contactName =
    row.contact.name || row.contact.pushName || row.contact.phone || "Contacto";
  const link = `${(process.env.WEB_PUBLIC_URL ?? "http://localhost:5173").replace(
    /\/$/,
    "",
  )}/inbox?c=${escalation.conversationId}`;
  const elapsedMinutes = Math.max(
    1,
    Math.round((Date.now() - notifiedAt.getTime()) / 60_000),
  );

  if (job.stage === "reminder") {
    const alreadyReminded =
      escalation.remindedAt &&
      escalation.remindedAt.getTime() >= notifiedAt.getTime();

    if (!alreadyReminded) {
      const target: SlaTarget | null =
        primary && primary.status === "active" ? primary : null;
      const text = buildFollowUpText({
        heading: "⏰ *Lembrete: escalação sem resposta (CodeZap)*",
        intro: `Este pedido continua à espera de resposta há ${elapsedMinutes} min.`,
        contactName,
        contactPhone: row.contact.phone,
        question: escalation.question,
        context: escalation.context,
        link,
      });

      const outcome = target
        ? await sendEscalationNotification({
            tenantId: job.tenantId,
            target,
            settings,
            text,
            subject: `Lembrete: apoio pendente — ${contactName}`,
            link,
            question: escalation.question,
            context: escalation.context,
            contactName,
            contactPhone: row.contact.phone,
            meta: { kind: "sla_reminder", escalationId: escalation.id },
          })
        : null;

      const now = new Date();
      await db
        .update(escalationRequests)
        .set({
          remindedAt: now,
          metadata: {
            ...(escalation.metadata ?? {}),
            slaReminder: {
              at: now.toISOString(),
              userId: target?.id ?? null,
              userName: target?.name ?? null,
              channel: outcome?.channel ?? null,
              status: outcome?.status ?? (target ? "skipped" : "no_recipient"),
              error:
                outcome?.error ??
                (target ? null : "Responsável inicial inexistente ou inativo"),
              elapsedMinutes,
            },
          },
          updatedAt: now,
        })
        .where(eq(escalationRequests.id, escalation.id));

      if (outcome?.status === "notified") {
        console.log(
          `[escalation-sla] Lembrete enviado a ${target?.email} (${outcome.channel}) para conversa ${escalation.conversationId}`,
        );
      } else {
        console.warn(
          `[escalation-sla] Lembrete não enviado na conversa ${escalation.conversationId}: ${
            outcome?.error ?? "sem destinatário"
          }`,
        );
      }
    }

    await scheduleSecondStage({
      tenantId: job.tenantId,
      escalationId: escalation.id,
      settings,
      notifiedAt,
    });
    return;
  }

  // Segunda etapa: evita repetir se já foi escalado neste ciclo.
  if (
    escalation.escalatedAt &&
    escalation.escalatedAt.getTime() >= notifiedAt.getTime()
  ) {
    return;
  }

  const second = await findSecondTarget({
    tenantId: job.tenantId,
    settings,
    excludeUserId: escalation.assignedUserId,
  });

  const primaryName = primary?.name ?? "equipa";
  const text = buildFollowUpText({
    heading: "🚨 *Escalação sem resposta (CodeZap)*",
    intro: `O pedido está sem resposta há ${elapsedMinutes} min. O responsável inicial foi ${primaryName}.`,
    contactName,
    contactPhone: row.contact.phone,
    question: escalation.question,
    context: escalation.context,
    link,
  });

  const outcome = second
    ? await sendEscalationNotification({
        tenantId: job.tenantId,
        target: second,
        settings,
        text,
        subject: `Sem resposta: apoio pendente — ${contactName}`,
        link,
        question: escalation.question,
        context: escalation.context,
        contactName,
        contactPhone: row.contact.phone,
        meta: { kind: "sla_second", escalationId: escalation.id },
      })
    : null;

  const now = new Date();
  await db
    .update(escalationRequests)
    .set({
      // O SLA terminou sem resposta. O pedido continua aberto para a equipa
      // poder respondê-lo (ou cancelá-lo) mais tarde.
      status: "unanswered",
      escalatedAt: now,
      metadata: {
        ...(escalation.metadata ?? {}),
        slaEscalated: {
          at: now.toISOString(),
          userId: second?.id ?? null,
          userName: second?.name ?? null,
          channel: outcome?.channel ?? null,
          status: outcome?.status ?? (second ? "skipped" : "no_recipient"),
          error:
            outcome?.error ??
            (second ? null : "Sem segundo responsável disponível"),
          elapsedMinutes,
          noRecipient: !second,
        },
      },
      updatedAt: now,
    })
    .where(eq(escalationRequests.id, escalation.id));

  if (outcome?.status === "notified") {
    console.log(
      `[escalation-sla] Escalado para ${second?.email} (${outcome.channel}) após ${elapsedMinutes} min na conversa ${escalation.conversationId}`,
    );
  } else {
    console.warn(
      `[escalation-sla] Sem resposta registada na conversa ${escalation.conversationId}: ${
        outcome?.error ?? "sem segundo responsável"
      }`,
    );
  }
}

async function scheduleSecondStage(input: {
  tenantId: string;
  escalationId: string;
  settings: TenantSettings;
  notifiedAt: Date;
}): Promise<void> {
  const slaMinutes = clampMinutes(input.settings.escalationSlaMinutes, 30, 1440);
  const secondAfterMinutes = Math.max(
    clampMinutes(input.settings.escalationSecondAfterMinutes, 60, 2880),
    slaMinutes + 1,
  );
  const dueAt = input.notifiedAt.getTime() + secondAfterMinutes * 60_000;
  const delayMs = Math.max(dueAt - Date.now(), 1_000);

  await enqueue(
    QUEUE_NAMES.escalationSla,
    {
      tenantId: input.tenantId,
      escalationId: input.escalationId,
      stage: "second",
      notifiedAt: input.notifiedAt.toISOString(),
    },
    {
      jobId: `escalation-sla-${input.escalationId}-second-${input.notifiedAt.getTime()}`,
      delayMs,
    },
  );
}

async function findSecondTarget(input: {
  tenantId: string;
  settings: TenantSettings;
  excludeUserId: string | null;
}): Promise<SlaTarget | null> {
  const configured = input.settings.escalationSecondUserId ?? null;
  if (configured && configured !== input.excludeUserId) {
    const [target] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.id, configured),
          eq(users.tenantId, input.tenantId),
          eq(users.status, "active"),
        ),
      )
      .limit(1);
    if (target) return target;
  }

  const conditions = [
    eq(users.tenantId, input.tenantId),
    eq(users.status, "active"),
    inArray(users.role, ["owner", "admin"]),
  ];
  if (input.excludeUserId) {
    conditions.push(ne(users.id, input.excludeUserId));
  }

  const candidates = await db
    .select()
    .from(users)
    .where(and(...conditions))
    .orderBy(desc(users.createdAt))
    .limit(10);

  return candidates.find((user) => user.role === "owner") ?? candidates[0] ?? null;
}

function buildFollowUpText(input: {
  heading: string;
  intro: string;
  contactName: string;
  contactPhone: string;
  question: string;
  context: string;
  link: string;
}): string {
  return [
    input.heading,
    ``,
    input.intro,
    ``,
    `*Cliente:* ${input.contactName} (${input.contactPhone})`,
    ``,
    `*Pergunta do cliente:*`,
    input.question || "(sem texto)",
    ``,
    input.context ? `*Contexto recente:*\n${input.context}\n` : "",
    `*Responder no CRM:* ${input.link}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}
