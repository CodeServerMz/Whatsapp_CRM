import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db, tenants, users } from "@codezap/database";
import type { JwtPayload } from "@codezap/shared";
import { env } from "../env.js";
import { addClient, removeClient } from "../lib/realtime.js";

interface SseTicket {
  tenantId: string;
  userId: string;
  expiresAt: number;
}

const TICKET_TTL_MS = 30_000;
const tickets = new Map<string, SseTicket>();

function cleanupTickets(): void {
  const now = Date.now();
  for (const [key, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(key);
  }
}

function issueTicket(payload: JwtPayload): string {
  cleanupTickets();
  const token = randomBytes(24).toString("base64url");
  tickets.set(token, {
    tenantId: payload.tenantId,
    userId: payload.sub,
    expiresAt: Date.now() + TICKET_TTL_MS,
  });
  return token;
}

function consumeTicket(token: string): SseTicket | null {
  const ticket = tickets.get(token);
  if (!ticket) return null;
  tickets.delete(token); // uso único
  if (ticket.expiresAt <= Date.now()) return null;
  return ticket;
}

export default async function eventRoutes(app: FastifyInstance) {
  // Emite um ticket efémero para evitar expor o access token em query string.
  app.post(
    "/ticket",
    { preHandler: [app.authenticate] },
    async (request) => {
      const auth = request.authUser!;
      return { ticket: issueTicket(auth), expiresInMs: TICKET_TTL_MS };
    },
  );

  app.get("/", async (request, reply) => {
    const query = request.query as { ticket?: string };
    const ticketToken = typeof query.ticket === "string" ? query.ticket : "";

    if (!ticketToken) {
      return reply.code(401).send({ error: "Ticket em falta" });
    }

    const ticket = consumeTicket(ticketToken);
    if (!ticket) {
      return reply.code(401).send({ error: "Ticket inválido ou expirado" });
    }

    // Verifica que o utilizador e o tenant continuam ativos no momento da ligação.
    const [user] = await db
      .select({ id: users.id, status: users.status, tenantId: users.tenantId })
      .from(users)
      .where(eq(users.id, ticket.userId))
      .limit(1);
    if (!user || user.status !== "active" || user.tenantId !== ticket.tenantId) {
      return reply.code(401).send({ error: "Sessão inválida" });
    }

    const [tenant] = await db
      .select({ id: tenants.id, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, ticket.tenantId))
      .limit(1);
    if (!tenant || tenant.status !== "active") {
      return reply.code(403).send({ error: "Empresa inactiva" });
    }

    const origin = request.headers.origin;
    const allowOrigin =
      typeof origin === "string" && env.corsOrigins.includes(origin)
        ? origin
        : undefined;

    reply.hijack();
    const headers: Record<string, string> = {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    };
    if (allowOrigin) {
      headers["Access-Control-Allow-Origin"] = allowOrigin;
      headers["Vary"] = "Origin";
    }
    reply.raw.writeHead(200, headers);
    reply.raw.write(`event: ready\ndata: {"ok":true}\n\n`);

    addClient(ticket.tenantId, reply.raw);

    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(`: ping\n\n`);
      } catch {
        /* o fecho será tratado no evento close */
      }
    }, 25_000);

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      removeClient(ticket.tenantId, reply.raw);
    });
  });
}
