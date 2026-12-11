import { and, desc, eq, gt, inArray } from "drizzle-orm";
import nodemailer from "nodemailer";
import {
  contacts,
  conversations,
  db,
  escalationRequests,
  messages,
  tenants,
  users,
  whatsappSessions,
} from "@codezap/database";
import { waha } from "../lib/waha.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";

export interface EscalationJob {
  tenantId: string;
  conversationId: string;
  reason: string;
  question?: string;
  /** Última mensagem inbound (para contexto/dedupe). */
  messageId?: string;
  /** Quando definido, atualiza este pedido em vez de criar um novo (retry). */
  escalationId?: string;
  /** Ignora o cooldown de notificações (reenvio manual). */
  force?: boolean;
}

export type TenantSettings = {
  escalationEnabled?: boolean;
  escalationUserId?: string | null;
  escalationWhatsapp?: boolean;
  escalationEmail?: boolean;
  escalationCooldownMinutes?: number;
  escalationSlaEnabled?: boolean;
  escalationSlaMinutes?: number;
  escalationSecondAfterMinutes?: number;
  escalationSecondUserId?: string | null;
};

export type EscalationStatus =
  | "pending"
  | "notified"
  | "unanswered"
  | "answered"
  | "failed"
  | "skipped"
  | "cancelled";

export type EscalationChannel = "whatsapp" | "email";

export type EscalationNotificationResult = {
  status: "notified" | "failed" | "skipped";
  channel: EscalationChannel;
  error: string | null;
  notifiedAt: Date | null;
  meta: Record<string, unknown>;
};

export async function processEscalationNotify(job: EscalationJob): Promise<void> {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, job.tenantId))
    .limit(1);
  if (!tenant) return;

  // Pedido já existente (reenvio manual): atualizamos o mesmo registo em vez
  // de criar duplicados.
  const [existing] = job.escalationId
    ? await db
        .select()
        .from(escalationRequests)
        .where(
          and(
            eq(escalationRequests.id, job.escalationId),
            eq(escalationRequests.tenantId, job.tenantId),
          ),
        )
        .limit(1)
    : [];

  if (existing && (existing.status === "answered" || existing.status === "cancelled")) {
    return;
  }

  const markSkipped = async (error: string) => {
    if (!existing) return;
    await db
      .update(escalationRequests)
      .set({ status: "skipped", error, updatedAt: new Date() })
      .where(eq(escalationRequests.id, existing.id));
  };

  const settings = (tenant.settings ?? {}) as TenantSettings;
  if (!settings.escalationEnabled) {
    await markSkipped("Escalação automática desativada nas definições");
    return;
  }

  const userId = settings.escalationUserId ?? null;
  if (!userId) {
    await markSkipped("Nenhum utilizador de escalação configurado");
    return;
  }

  const [target] = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.tenantId, job.tenantId),
        eq(users.status, "active"),
      ),
    )
    .limit(1);
  if (!target) {
    await markSkipped("Utilizador de escalação inválido ou inativo");
    return;
  }

  const [row] = await db
    .select({ conversation: conversations, contact: contacts })
    .from(conversations)
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(
      and(
        eq(conversations.id, job.conversationId),
        eq(conversations.tenantId, job.tenantId),
      ),
    )
    .limit(1);
  if (!row) {
    await markSkipped("Conversa não encontrada");
    return;
  }

  // Cooldown por conversa: evita avisar a equipa repetidamente. Reenvios
  // manuais (force) e pedidos existentes ignoram esta verificação.
  if (!job.force && !existing) {
    const cooldownMin = Math.min(
      Math.max(Number(settings.escalationCooldownMinutes ?? 30), 1),
      1440,
    );
    const since = new Date(Date.now() - cooldownMin * 60_000);
    const [recent] = await db
      .select({ id: escalationRequests.id })
      .from(escalationRequests)
      .where(
        and(
          eq(escalationRequests.conversationId, job.conversationId),
          eq(escalationRequests.tenantId, job.tenantId),
          gt(escalationRequests.createdAt, since),
          // Só conta como "já avisámos" se a notificação foi mesmo entregue.
          // "unanswered" também conta: evita novos avisos logo após o SLA expirar.
          inArray(escalationRequests.status, ["notified", "unanswered", "answered"]),
        ),
      )
      .limit(1);
    if (recent) return;
  }

  const question =
    (job.question ?? existing?.question ?? "").trim() ||
    (await lastInboundBody(job.conversationId));
  const context = await buildContext(job.conversationId);

  const contactName =
    row.contact.name || row.contact.pushName || row.contact.phone || "Contacto";
  const appUrl = (process.env.WEB_PUBLIC_URL ?? "http://localhost:5173").replace(
    /\/$/,
    "",
  );
  const link = `${appUrl}/inbox?c=${job.conversationId}`;

  const text = [
    `⚠️ *Preciso de ajuda (CodeZap)*`,
    ``,
    `O agente não conseguiu responder com confiança e precisa de apoio humano.`,
    ``,
    `*Cliente:* ${contactName} (${row.contact.phone})`,
    `*Motivo:* ${humanReason(job.reason)}`,
    ``,
    `*Pergunta do cliente:*`,
    question || "(sem texto)",
    ``,
    context ? `*Contexto recente:*\n${context}\n` : "",
    `*Responder no CRM:* ${link}`,
  ]
    .filter((l) => l !== "")
    .join("\n");

  const notification = await sendEscalationNotification({
    tenantId: job.tenantId,
    target,
    settings,
    text,
    subject: `Preciso de ajuda: ${contactName}`,
    link,
    question,
    context,
    contactName,
    contactPhone: row.contact.phone,
    meta: { reason: job.reason, link },
  });
  const { status, channel, error, notifiedAt } = notification;
  const meta = notification.meta;

  // Guarda o alvo de SLA deste ciclo para as métricas continuarem corretas
  // mesmo que as definições mudem mais tarde.
  if (settings.escalationSlaEnabled) {
    const slaMinutes = clampMinutes(settings.escalationSlaMinutes, 30, 1440);
    meta.slaTargetMinutes = slaMinutes;
    meta.slaSecondAfterMinutes = Math.max(
      clampMinutes(settings.escalationSecondAfterMinutes, 60, 2880),
      slaMinutes + 1,
    );
  }

  const previousMeta = { ...(existing?.metadata ?? {}) };
  // Um novo aviso começa um novo ciclo de SLA; limpa o estado do ciclo anterior.
  delete previousMeta.slaReminder;
  delete previousMeta.slaEscalated;
  delete previousMeta.slaPausedAt;
  delete previousMeta.slaPausedBy;

  const values = {
    assignedUserId: target.id,
    channel,
    status,
    reason: job.reason,
    question: question.slice(0, 2000),
    context: context.slice(0, 4000),
    notifiedAt,
    // Cada notificação inicia um novo ciclo de SLA.
    remindedAt: null,
    escalatedAt: null,
    error,
    metadata: { ...previousMeta, ...meta },
    updatedAt: new Date(),
    ...(job.messageId ? { messageId: job.messageId } : {}),
  };

  let escalationId = existing?.id ?? null;
  if (existing) {
    await db
      .update(escalationRequests)
      .set(values)
      .where(eq(escalationRequests.id, existing.id));
  } else {
    const [inserted] = await db
      .insert(escalationRequests)
      .values({
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        messageId: job.messageId ?? null,
        ...values,
      })
      .returning({ id: escalationRequests.id });
    escalationId = inserted?.id ?? null;
  }

  if (status === "notified" && notifiedAt && escalationId) {
    await scheduleSlaReminder({
      tenantId: job.tenantId,
      escalationId,
      settings,
      notifiedAt,
    }).catch((err) => {
      console.warn(
        `[escalation] Falha ao agendar SLA da escalação ${escalationId}:`,
        (err as Error).message,
      );
    });
  }

  if (status === "notified") {
    console.log(
      `[escalation] Notificado ${target.email} (${channel}) sobre conversa ${job.conversationId}`,
    );
  } else {
    console.warn(
      `[escalation] Não notificado (${status}) conversa ${job.conversationId}: ${error ?? ""}`,
    );
  }
}

async function scheduleSlaReminder(input: {
  tenantId: string;
  escalationId: string;
  settings: TenantSettings;
  notifiedAt: Date;
}): Promise<void> {
  if (!input.settings.escalationSlaEnabled) return;

  const minutes = clampMinutes(input.settings.escalationSlaMinutes, 30, 1440);
  await enqueue(
    QUEUE_NAMES.escalationSla,
    {
      tenantId: input.tenantId,
      escalationId: input.escalationId,
      stage: "reminder",
      notifiedAt: input.notifiedAt.toISOString(),
    },
    {
      jobId: `escalation-sla-${input.escalationId}-reminder-${input.notifiedAt.getTime()}`,
      delayMs: minutes * 60_000,
    },
  );
}

export function clampMinutes(
  value: unknown,
  fallback: number,
  max = 1440,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.round(parsed), 1), max);
}

/**
 * Envia uma notificação para um utilizador pelos canais ativos do tenant.
 * WhatsApp tem prioridade; o email é fallback/reforço quando configurado.
 * Usado tanto no aviso inicial como nos lembretes de SLA.
 */
export async function sendEscalationNotification(input: {
  tenantId: string;
  target: {
    id?: string;
    phone: string | null;
    email: string | null;
    name?: string | null;
  };
  settings: TenantSettings;
  text: string;
  subject: string;
  link: string;
  question: string;
  context: string;
  contactName: string;
  contactPhone: string;
  meta?: Record<string, unknown>;
}): Promise<EscalationNotificationResult> {
  const wantsWhatsapp = input.settings.escalationWhatsapp !== false; // default true
  const wantsEmail = input.settings.escalationEmail === true;

  let status: "notified" | "failed" | "skipped" = "skipped";
  let channel: EscalationChannel = wantsWhatsapp ? "whatsapp" : "email";
  let error: string | null = null;
  let notifiedAt: Date | null = null;
  const meta: Record<string, unknown> = { ...(input.meta ?? {}) };

  if (wantsWhatsapp) {
    const phone = normalizePhone(input.target.phone);
    if (!phone) {
      error = "Utilizador de escalação sem telefone/WhatsApp configurado";
    } else {
      const sessionName = await pickSession(input.tenantId);
      if (!sessionName) {
        error = "Nenhuma sessão WhatsApp WORKING para enviar a escalação";
      } else {
        try {
          const chatId = `${phone}@c.us`;
          await waha.sendText({
            session: sessionName,
            chatId,
            text: input.text,
          });
          status = "notified";
          channel = "whatsapp";
          notifiedAt = new Date();
          meta.sessionName = sessionName;
          meta.to = chatId;
        } catch (err) {
          status = "failed";
          error = (err as Error).message.slice(0, 500);
        }
      }
    }
  }

  if (wantsEmail && input.target.email) {
    // O email é tentado sempre que ativo: serve de fallback se o WhatsApp
    // falhar e de reforço quando ambos os canais estão ligados.
    const emailResult = await sendEscalationEmail({
      to: input.target.email,
      subject: input.subject,
      text: input.text,
      link: input.link,
      question: input.question,
      context: input.context,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
    }).catch((err) => ({ ok: false as const, error: (err as Error).message }));

    if (emailResult.ok) {
      meta.emailTo = input.target.email;
      if (status !== "notified") {
        status = "notified";
        channel = "email";
        notifiedAt = new Date();
      }
    } else {
      meta.emailTo = input.target.email;
      const emailError = `Email não enviado: ${emailResult.error}`;
      error =
        status === "notified"
          ? error
          : [error, emailError].filter(Boolean).join(" | ");
    }
  } else if (wantsEmail) {
    meta.emailTo = input.target.email ?? null;
    if (status !== "notified") {
      error = [error, "Utilizador de escalação sem email configurado"]
        .filter(Boolean)
        .join(" | ");
    }
  }

  // Nenhum canal ativo/possível: não vale a pena deixar o pedido "pending".
  if (status === "skipped" && !error) {
    error = "Escalação ativa mas sem canais configurados";
  }

  return { status, channel, error, notifiedAt, meta };
}

async function lastInboundBody(conversationId: string): Promise<string> {
  const [row] = await db
    .select({ body: messages.body })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.direction, "inbound"),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return row?.body ?? "";
}

async function buildContext(conversationId: string): Promise<string> {
  const rows = await db
    .select({
      direction: messages.direction,
      body: messages.body,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(6);

  return rows
    .reverse()
    .map((m) => {
      const who = m.direction === "inbound" ? "Cliente" : "Agente";
      const body = (m.body || "").replace(/\s+/g, " ").trim().slice(0, 220);
      return `- ${who}: ${body}`;
    })
    .join("\n");
}

async function pickSession(tenantId: string): Promise<string | null> {
  const [session] = await db
    .select({ name: whatsappSessions.wahaSessionName })
    .from(whatsappSessions)
    .where(
      and(
        eq(whatsappSessions.tenantId, tenantId),
        eq(whatsappSessions.status, "WORKING"),
      ),
    )
    .orderBy(desc(whatsappSessions.isDefault), desc(whatsappSessions.updatedAt))
    .limit(1);
  return session?.name ?? null;
}

function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  return digits;
}

type EmailResult = { ok: true; messageId?: string } | { ok: false; error: string };

/**
 * Envia o pedido de escalação por email (fallback). Requer SMTP configurado em
 * `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS` (e opcional `SMTP_FROM`).
 */
async function sendEscalationEmail(input: {
  to: string;
  subject: string;
  text: string;
  link: string;
  question: string;
  context: string;
  contactName: string;
  contactPhone: string;
}): Promise<EmailResult> {
  const host = process.env.SMTP_HOST;
  if (!host) return { ok: false, error: "SMTP não configurado" };

  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const from =
    process.env.SMTP_FROM ??
    process.env.SMTP_USER ??
    "CodeZap <no-reply@codezap.local>";

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" }
      : undefined,
  });

  try {
    const info = await transport.sendMail({
      from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: buildEmailHtml(input),
    });
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    return { ok: false, error: (err as Error).message.slice(0, 300) };
  } finally {
    transport.close();
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildEmailHtml(input: {
  link: string;
  question: string;
  context: string;
  contactName: string;
  contactPhone: string;
}): string {
  const contextHtml = input.context
    ? `<p><strong>Contexto recente:</strong></p><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(
        input.context,
      )}</pre>`
    : "";
  return `
    <div style="font-family:system-ui,sans-serif;line-height:1.5;color:#0f172a">
      <h2 style="margin:0 0 12px">Preciso de ajuda (CodeZap)</h2>
      <p>O agente não conseguiu responder com confiança e precisa de apoio humano.</p>
      <p><strong>Cliente:</strong> ${escapeHtml(input.contactName)} (${escapeHtml(
        input.contactPhone,
      )})</p>
      <p><strong>Pergunta do cliente:</strong></p>
      <blockquote style="margin:0;padding-left:12px;border-left:3px solid #cbd5e1">${escapeHtml(
        input.question || "(sem texto)",
      )}</blockquote>
      ${contextHtml}
      <p style="margin-top:16px">
        <a href="${escapeHtml(input.link)}" style="background:#4f46e5;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">
          Responder no CRM
        </a>
      </p>
      <p style="font-size:12px;color:#64748b">${escapeHtml(input.link)}</p>
    </div>
  `;
}

function humanReason(reason: string): string {
  const map: Record<string, string> = {
    ia: "a IA sinalizou que não tem confiança / precisa de humano",
    erro_ia: "erro ao gerar resposta da IA",
    sem_agente_ativo: "não existe agente ativo configurado",
    playbook: "o fluxo (playbook) pediu encaminhamento humano",
    manual: "um agente pediu apoio manualmente",
  };
  return map[reason] ?? reason;
}
