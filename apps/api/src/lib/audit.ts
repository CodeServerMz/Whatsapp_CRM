import type { FastifyRequest } from "fastify";
import { auditLogs, db } from "@codezap/database";

export interface AuditEntry {
  tenantId: string;
  userId?: string | null;
  /** Ação legível, ex.: `auth.login` ou `POST /users`. */
  action: string;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Escreve um registo de auditoria. Nunca lança: uma falha ao auditar não deve
 * quebrar a operação principal (é apenas registada no log da aplicação).
 */
export async function recordAudit(
  request: FastifyRequest,
  entry: AuditEntry,
): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      tenantId: entry.tenantId,
      userId: entry.userId ?? null,
      action: entry.action,
      entity: entry.entity ?? null,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
    });
  } catch (error) {
    request.log.error(
      { err: error, action: entry.action },
      "Falha ao registar auditoria",
    );
  }
}
