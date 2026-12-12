import {
  contacts,
  conversations,
  db,
  messages,
  tenants,
} from "@codezap/database";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { sendAutoMessage } from "./auto-message.js";
import { isWithinBusinessHours } from "./business-hours.js";

const DAY_MINUTES = 24 * 60;

function positiveInt(raw: unknown, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/** Estados em que uma mensagem outbound foi realmente enviada ao cliente. */
const DELIVERED_STATUSES = ["queued", "sent", "delivered", "read"];

export interface FollowUpResult {
  tenantsChecked: number;
  sent: number;
}

/**
 * Verifica conversas sem resposta do cliente e envia um follow-up automático
 * (uma vez por período de inatividade, até ao máximo configurado). Só envia
 * dentro do horário de atendimento e quando a última mensagem foi nossa.
 */
export async function runFollowUps(now = new Date()): Promise<FollowUpResult> {
  const activeTenants = await db
    .select()
    .from(tenants)
    .where(eq(tenants.status, "active"));

  let sent = 0;

  for (const tenant of activeTenants) {
    const settings = (tenant.settings ?? {}) as Record<string, unknown>;
    const message =
      typeof settings.followUpMessage === "string"
        ? settings.followUpMessage.trim()
        : "";
    if (!settings.followUpEnabled || !message) continue;
    if (!isWithinBusinessHours(settings, now)) continue;

    const afterMinutes = positiveInt(settings.followUpAfterMinutes, DAY_MINUTES);
    const max = Math.min(positiveInt(settings.followUpMax, 1), 5);
    const cutoff = new Date(now.getTime() - afterMinutes * 60_000);

    const candidates = await db
      .select({ conversation: conversations, contact: contacts })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(
        and(
          eq(conversations.tenantId, tenant.id),
          eq(conversations.aiEnabled, true),
          // Só conversas a decorrer normalmente: conversas pendentes aguardam
          // resposta humana/escada e não devem receber follow-up automático.
          eq(conversations.status, "open"),
          eq(contacts.optOut, false),
          lt(conversations.followUpCount, max),
          lt(conversations.lastMessageAt, cutoff),
          or(
            isNull(conversations.botPausedUntil),
            lt(conversations.botPausedUntil, now),
          ),
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(50);

    for (const { conversation, contact } of candidates) {
      const [last] = await db
        .select({
          direction: messages.direction,
          status: messages.status,
        })
        .from(messages)
        .where(eq(messages.conversationId, conversation.id))
        .orderBy(desc(messages.createdAt))
        .limit(1);

      // Só faz sentido seguir quem já recebeu a nossa mensagem e não respondeu.
      if (
        !last ||
        last.direction !== "outbound" ||
        !DELIVERED_STATUSES.includes(last.status)
      ) {
        continue;
      }

      try {
        await sendAutoMessage({
          tenantId: tenant.id,
          conversation,
          contact,
          body: message,
          metadata: {
            type: "follow_up",
            followUpCount: conversation.followUpCount + 1,
            followUpAfterMinutes: afterMinutes,
          },
          conversationPatch: {
            followUpCount: conversation.followUpCount + 1,
            followUpSentAt: new Date(),
          },
        });
        sent += 1;
      } catch (error) {
        console.warn(
          `[follow-up] Falha ao agendar follow-up (${conversation.id}):`,
          (error as Error).message,
        );
      }
    }
  }

  return { tenantsChecked: activeTenants.length, sent };
}

let interval: NodeJS.Timeout | null = null;
let kickoff: NodeJS.Timeout | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const result = await runFollowUps();
    if (result.sent > 0) {
      console.log(
        `[follow-up] ${result.sent} follow-up(s) agendado(s) em ${result.tenantsChecked} empresa(s)`,
      );
    }
  } catch (error) {
    console.error("[follow-up] verificação falhou:", (error as Error).message);
  } finally {
    running = false;
  }
}

export function startFollowUps(): void {
  if (interval) return;
  const minutes = positiveInt(process.env.FOLLOWUP_INTERVAL_MINUTES, 5);

  kickoff = setTimeout(() => void tick(), 45_000);
  kickoff.unref();

  interval = setInterval(() => void tick(), minutes * 60_000);
  interval.unref();

  console.log(`[follow-up] verificação automática a cada ${minutes} min`);
}

export function stopFollowUps(): void {
  if (kickoff) clearTimeout(kickoff);
  if (interval) clearInterval(interval);
  kickoff = null;
  interval = null;
}
