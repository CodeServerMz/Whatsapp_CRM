import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { db, tenants, whatsappSessions } from "@codezap/database";
import {
  wahaPairingCodeSchema,
  wahaSessionCreateSchema,
} from "@codezap/shared";
import { waha, WahaError } from "@codezap/waha";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";

function extractEngine(session: {
  engine?: Record<string, unknown> | string;
}): string | undefined {
  if (typeof session.engine === "string") return session.engine;
  const engine = session.engine?.engine;
  return typeof engine === "string" ? engine : undefined;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureSessionReady(name: string) {
  let remote = await waha.getSession(name);
  if (remote.status === "WORKING" || remote.status === "SCAN_QR_CODE") {
    return remote;
  }

  let restarted = false;
  if (remote.status === "FAILED") {
    await waha.restartSession(name);
    restarted = true;
  } else {
    await waha.startSession(name);
  }

  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    await sleep(1_000);
    remote = await waha.getSession(name);
    if (remote.status === "SCAN_QR_CODE" || remote.status === "WORKING") {
      return remote;
    }
    if (remote.status === "FAILED" && !restarted) {
      await waha.restartSession(name);
      restarted = true;
    }
  }

  return remote;
}

function handleWahaError(error: unknown): never {
  if (error instanceof WahaError) {
    throw new AppError(
      `WAHA: ${error.message}${error.body ? ` — ${error.body.slice(0, 200)}` : ""}`,
      502,
    );
  }
  throw error;
}

export default async function wahaRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/sessions", async (request) => {
    const tenantId = request.authUser!.tenantId;
    return db
      .select()
      .from(whatsappSessions)
      .where(eq(whatsappSessions.tenantId, tenantId))
      .orderBy(desc(whatsappSessions.isDefault), desc(whatsappSessions.createdAt));
  });

  app.post(
    "/sessions",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const input = wahaSessionCreateSchema.parse(request.body);

      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);

      const wahaSessionName = `${tenant?.slug ?? "tenant"}_${randomBytes(4).toString("hex")}`;

      if (input.isDefault) {
        await db
          .update(whatsappSessions)
          .set({ isDefault: false })
          .where(eq(whatsappSessions.tenantId, tenantId));
      }

      const [session] = await db
        .insert(whatsappSessions)
        .values({
          tenantId,
          wahaSessionName,
          label: input.label,
          engine: process.env.WAHA_DEFAULT_ENGINE ?? "NOWEB",
          status: "STOPPED",
          isDefault: input.isDefault,
          metadata: { tenantId },
        })
        .returning();

      let responseSession = session;
      try {
        const remote = await waha.createSession({
          name: wahaSessionName,
          metadata: { tenantId, localSessionId: session.id },
          // Ativa o store do NOWEB para podermos importar o histórico.
          nowebStore: input.syncHistory
            ? { enabled: true, fullSync: input.fullSync }
            : undefined,
        });
        const engine = extractEngine(remote);
        if (engine && engine !== session.engine) {
          const [updated] = await db
            .update(whatsappSessions)
            .set({ engine, updatedAt: new Date() })
            .where(eq(whatsappSessions.id, session.id))
            .returning();
          responseSession = updated ?? session;
        }
      } catch (error) {
        app.log.warn({ err: error }, "Falha ao criar sessão WAHA; mantida na BD");
      }

      return reply.code(201).send(responseSession);
    },
  );

  app.get(
    "/sessions/:id/qr",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);

      try {
        const remote = await ensureSessionReady(session.wahaSessionName);
        const [updated] = await db
          .update(whatsappSessions)
          .set({
            status: remote.status ?? "UNKNOWN",
            engine: extractEngine(remote) ?? session.engine,
            lastStatusAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(whatsappSessions.id, id))
          .returning();

        if (remote.status === "WORKING") {
          return {
            status: remote.status,
            mimetype: null,
            base64: null,
            dataUrl: null,
            session: updated,
          };
        }

        if (remote.status !== "SCAN_QR_CODE") {
          throw new AppError(
            `O WAHA não está pronto para gerar o QR (estado: ${remote.status ?? "UNKNOWN"}). Tenta novamente.`,
            502,
          );
        }

        const qr = await waha.getQr(session.wahaSessionName);
        return {
          status: remote.status,
          mimetype: qr.mimetype,
          base64: qr.data,
          dataUrl: `data:${qr.mimetype};base64,${qr.data}`,
          session: updated,
        };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.post(
    "/sessions/:id/pairing-code",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      const input = wahaPairingCodeSchema.parse(request.body);
      const phoneNumber = input.phoneNumber.replace(/\D/g, "");

      try {
        const remote = await ensureSessionReady(session.wahaSessionName);
        const [updated] = await db
          .update(whatsappSessions)
          .set({
            phoneNumber,
            status: remote.status ?? "UNKNOWN",
            engine: extractEngine(remote) ?? session.engine,
            lastStatusAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(whatsappSessions.id, id))
          .returning();

        if (remote.status === "WORKING") {
          return { status: remote.status, code: null, session: updated };
        }

        if (remote.status !== "SCAN_QR_CODE") {
          throw new AppError(
            `O WAHA não está pronto para gerar o código (estado: ${remote.status ?? "UNKNOWN"}). Tenta novamente.`,
            502,
          );
        }

        const pairing = await waha.requestPairingCode(
          session.wahaSessionName,
          phoneNumber,
        );
        return {
          status: remote.status,
          code: pairing.code,
          session: updated,
        };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.get("/sessions/:id/status", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const session = await findSession(tenantId, id);

    try {
      const remote = await waha.getSession(session.wahaSessionName);
      const [updated] = await db
        .update(whatsappSessions)
        .set({
          status: remote.status ?? "UNKNOWN",
          engine: extractEngine(remote) ?? session.engine,
          phoneNumber: remote.me?.id?.split("@")[0] ?? session.phoneNumber,
          pushName: remote.me?.pushName ?? session.pushName,
          lastStatusAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(whatsappSessions.id, id))
        .returning();
      return { session: updated, remote };
    } catch (error) {
      handleWahaError(error);
    }
  });

  // Importa o histórico de chats/mensagens a partir do store da WAHA.
  app.post(
    "/sessions/:id/sync-history",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      const body = (request.body ?? {}) as {
        chatsLimit?: number;
        messagesPerChat?: number;
      };

      if (session.status !== "WORKING") {
        throw new AppError(
          "A sessão tem de estar ligada (WORKING) para importar o histórico",
          409,
        );
      }

      await enqueue(
        QUEUE_NAMES.historySync,
        {
          sessionId: session.id,
          tenantId,
          chatsLimit: body.chatsLimit,
          messagesPerChat: body.messagesPerChat,
        },
        { jobId: `history-${session.id}-${Date.now()}` },
      );

      return reply.code(202).send({ queued: true });
    },
  );

  app.post(
    "/sessions/:id/start",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      try {
        const remote = await waha.getSession(session.wahaSessionName);
        if (remote.status === "FAILED") {
          await waha.restartSession(session.wahaSessionName);
        } else {
          await waha.startSession(session.wahaSessionName);
        }
        return { ok: true };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.post(
    "/sessions/:id/stop",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      try {
        await waha.stopSession(session.wahaSessionName);
        await db
          .update(whatsappSessions)
          .set({ status: "STOPPED", updatedAt: new Date() })
          .where(eq(whatsappSessions.id, id));
        return { ok: true };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.post(
    "/sessions/:id/restart",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      try {
        await waha.restartSession(session.wahaSessionName);
        return { ok: true };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.post(
    "/sessions/:id/logout",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      try {
        await waha.logoutSession(session.wahaSessionName);
        await db
          .update(whatsappSessions)
          .set({
            status: "STOPPED",
            phoneNumber: null,
            pushName: null,
            updatedAt: new Date(),
          })
          .where(eq(whatsappSessions.id, id));
        return { ok: true };
      } catch (error) {
        handleWahaError(error);
      }
    },
  );

  app.delete(
    "/sessions/:id",
    { preHandler: [app.requireRole("owner", "admin")] },
    async (request, reply) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };
      const session = await findSession(tenantId, id);
      try {
        await waha.deleteSession(session.wahaSessionName);
      } catch (error) {
        app.log.warn({ err: error }, "Falha ao apagar sessão WAHA");
      }
      await db.delete(whatsappSessions).where(eq(whatsappSessions.id, id));
      return reply.code(204).send();
    },
  );
}

async function findSession(tenantId: string, id: string) {
  const [session] = await db
    .select()
    .from(whatsappSessions)
    .where(
      and(eq(whatsappSessions.id, id), eq(whatsappSessions.tenantId, tenantId)),
    )
    .limit(1);
  if (!session) throw notFound("Sessão WhatsApp");
  return session;
}
