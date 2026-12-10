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

type TenantSettings = {
  escalationEnabled?: boolean;
  escalationUserId?: string | null;
  escalationWhatsapp?: boolean;
  escalationEmail?: boolean;
  escalationCooldownMinutes?: number;
};

type EscalationStatus =
  | "pending"
  | "notified"
  | "answered"
  | "failed"
  | "skipped"
  | "cancelled";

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
          inArray(escalationRequests.status, ["notified", "answered"]),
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

  const wantsWhatsapp = settings.escalationWhatsapp !== false; // default true
  const wantsEmail = settings.escalationEmail === true;

  // WhatsApp é o canal prioritário; o email é tentado como alternativa (ou
  // como reforço, se ambos estiverem ativos).
  let status: EscalationStatus = "skipped";
  let channel: "whatsapp" | "email" = wantsWhatsapp ? "whatsapp" : "email";
  let error: string | null = null;
  let notifiedAt: Date | null = null;
  const meta: Record<string, unknown> = { reason: job.reason, link };

  if (wantsWhatsapp) {
    const phone = normalizePhone(target.phone);
    if (!phone) {
      error = "Utilizador de escalação sem telefone/WhatsApp configurado";
    } else {
      const sessionName = await pickSession(job.tenantId);
      if (!sessionName) {
        error = "Nenhuma sessão WhatsApp WORKING para enviar a escalação";
      } else {
        try {
          const chatId = `${phone}@c.us`;
          await waha.sendText({ session: sessionName, chatId, text });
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

  if (wantsEmail && target.email) {
    // O email é tentado sempre que ativo: serve de fallback se o WhatsApp
    // falhar e de reforço quando ambos os canais estão ligados.
    const emailResult = await sendEscalationEmail({
      to: target.email,
      subject: `Preciso de ajuda: ${contactName}`,
      text,
      link,
      question,
      context,
      contactName,
      contactPhone: row.contact.phone,
    }).catch((err) => ({ ok: false as const, error: (err as Error).message }));

    if (emailResult.ok) {
      meta.emailTo = target.email;
      if (status !== "notified") {
        status = "notified";
        channel = "email";
        notifiedAt = new Date();
      }
    } else {
      meta.emailTo = target.email;
      const emailError = `Email não enviado: ${emailResult.error}`;
      error =
        status === "notified" ? error : [error, emailError].filter(Boolean).join(" | ");
    }
  } else if (wantsEmail) {
    meta.emailTo = target.email ?? null;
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

  const values = {
    assignedUserId: target.id,
    channel,
    status,
    reason: job.reason,
    question: question.slice(0, 2000),
    context: context.slice(0, 4000),
    notifiedAt,
    error,
    metadata: { ...(existing?.metadata ?? {}), ...meta },
    updatedAt: new Date(),
    ...(job.messageId ? { messageId: job.messageId } : {}),
  };

  if (existing) {
    await db
      .update(escalationRequests)
      .set(values)
      .where(eq(escalationRequests.id, existing.id));
  } else {
    await db.insert(escalationRequests).values({
      tenantId: job.tenantId,
      conversationId: job.conversationId,
      messageId: job.messageId ?? null,
      ...values,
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
