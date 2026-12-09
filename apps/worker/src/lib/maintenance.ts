import { and, isNotNull, lt, or } from "drizzle-orm";
import { auditLogs, db, refreshTokens, webhookEvents } from "@codezap/database";

const DAY_MS = 24 * 60 * 60 * 1000;

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export interface MaintenanceResult {
  webhookEventsDeleted: number;
  refreshTokensDeleted: number;
  auditLogsDeleted: number;
}

/**
 * Remove dados operacionais antigos para o crescimento da BD não ser
 * indefinido:
 * - `webhook_events` processados mantêm-se `WEBHOOK_EVENT_RETENTION_DAYS`;
 *   eventos falhados/por processar ficam o triplo do tempo para diagnóstico.
 * - `refresh_tokens` expirados ou revogados há mais de
 *   `REFRESH_TOKEN_RETENTION_DAYS` são apagados (a deteção de reutilização só
 *   é útil dentro dessa janela).
 * - `audit_logs` com mais de `AUDIT_LOG_RETENTION_DAYS` são apagados.
 */
export async function runMaintenance(
  now = new Date(),
): Promise<MaintenanceResult> {
  const webhookRetentionDays = positiveInt(
    process.env.WEBHOOK_EVENT_RETENTION_DAYS,
    14,
  );
  const refreshRetentionDays = positiveInt(
    process.env.REFRESH_TOKEN_RETENTION_DAYS,
    7,
  );
  const auditRetentionDays = positiveInt(
    process.env.AUDIT_LOG_RETENTION_DAYS,
    90,
  );

  const processedCutoff = new Date(
    now.getTime() - webhookRetentionDays * DAY_MS,
  );
  const staleCutoff = new Date(
    now.getTime() - webhookRetentionDays * 3 * DAY_MS,
  );

  const processed = await db
    .delete(webhookEvents)
    .where(
      and(
        isNotNull(webhookEvents.processedAt),
        lt(webhookEvents.createdAt, processedCutoff),
      ),
    );

  const stale = await db
    .delete(webhookEvents)
    .where(lt(webhookEvents.createdAt, staleCutoff));

  const refreshCutoff = new Date(
    now.getTime() - refreshRetentionDays * DAY_MS,
  );
  const expired = await db.delete(refreshTokens).where(
    or(
      lt(refreshTokens.expiresAt, refreshCutoff),
      and(
        isNotNull(refreshTokens.revokedAt),
        lt(refreshTokens.revokedAt, refreshCutoff),
      ),
    ),
  );

  const auditCutoff = new Date(now.getTime() - auditRetentionDays * DAY_MS);
  const oldAuditLogs = await db
    .delete(auditLogs)
    .where(lt(auditLogs.createdAt, auditCutoff));

  return {
    webhookEventsDeleted: (processed.rowCount ?? 0) + (stale.rowCount ?? 0),
    refreshTokensDeleted: expired.rowCount ?? 0,
    auditLogsDeleted: oldAuditLogs.rowCount ?? 0,
  };
}

let interval: NodeJS.Timeout | null = null;
let kickoff: NodeJS.Timeout | null = null;
let running = false;

async function tick(): Promise<void> {
  // Evita execuções sobrepostas se uma limpeza demorar mais que o intervalo.
  if (running) return;
  running = true;
  try {
    const result = await runMaintenance();
    if (
      result.webhookEventsDeleted > 0 ||
      result.refreshTokensDeleted > 0 ||
      result.auditLogsDeleted > 0
    ) {
      console.log(
        `[maintenance] removidos ${result.webhookEventsDeleted} webhook_events, ${result.refreshTokensDeleted} refresh_tokens e ${result.auditLogsDeleted} audit_logs`,
      );
    }
  } catch (error) {
    console.error("[maintenance] limpeza falhou:", (error as Error).message);
  } finally {
    running = false;
  }
}

export function startMaintenance(): void {
  if (interval) return;

  const minutes = positiveInt(process.env.MAINTENANCE_INTERVAL_MINUTES, 360);

  // Primeira execução pouco depois do arranque, para não competir com o
  // aquecimento dos workers.
  kickoff = setTimeout(() => void tick(), 30_000);
  kickoff.unref();

  interval = setInterval(() => void tick(), minutes * 60_000);
  interval.unref();

  console.log(`[maintenance] limpeza automática a cada ${minutes} min`);
}

export function stopMaintenance(): void {
  if (kickoff) clearTimeout(kickoff);
  if (interval) clearInterval(interval);
  kickoff = null;
  interval = null;
}
