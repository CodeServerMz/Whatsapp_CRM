import type { FastifyInstance } from "fastify";
import type { JwtPayload } from "@codezap/shared";
import { addClient, removeClient } from "../lib/realtime.js";

export default async function eventRoutes(app: FastifyInstance) {
  app.get("/", async (request, reply) => {
    const query = request.query as { token?: string };
    const header = request.headers.authorization;
    const token = query.token ?? (header?.startsWith("Bearer ") ? header.slice(7) : undefined);

    if (!token) {
      return reply.code(401).send({ error: "Token em falta" });
    }

    let payload: JwtPayload;
    try {
      payload = app.jwt.verify<JwtPayload>(token);
    } catch {
      return reply.code(401).send({ error: "Token inválido" });
    }

    if (payload.type !== "access") {
      return reply.code(401).send({ error: "Token inválido" });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": request.headers.origin ?? "*",
      "Access-Control-Allow-Credentials": "true",
    });
    reply.raw.write(`event: ready\ndata: {"ok":true}\n\n`);

    addClient(payload.tenantId, reply.raw);

    const heartbeat = setInterval(() => {
      reply.raw.write(`: ping\n\n`);
    }, 25_000);

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      removeClient(payload.tenantId, reply.raw);
    });
  });
}
