import { mkdir } from "node:fs/promises";
import Fastify from "fastify";
import cors from "@fastify/cors";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { env } from "./env.js";
import authPlugin from "./plugins/auth.js";
import { AppError } from "./lib/errors.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import contactRoutes from "./routes/contacts.js";
import conversationRoutes from "./routes/conversations.js";
import messageRoutes from "./routes/messages.js";
import agentRoutes from "./routes/agents.js";
import knowledgeRoutes from "./routes/knowledge.js";
import feedbackRoutes from "./routes/feedback.js";
import learningRoutes from "./routes/learning.js";
import quickReplyRoutes from "./routes/quick-replies.js";
import automationRoutes from "./routes/automations.js";
import playbookRoutes from "./routes/playbooks.js";
import wahaRoutes from "./routes/waha.js";
import webhookRoutes from "./routes/webhooks.js";
import analyticsRoutes from "./routes/analytics.js";
import escalationRoutes from "./routes/escalations.js";
import eventRoutes from "./routes/events.js";
import healthRoutes from "./routes/health.js";
import { recordAudit } from "./lib/audit.js";

const AUDITED_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export async function buildServer() {
  const app = Fastify({
    logger: {
      level: env.nodeEnv === "development" ? "info" : "warn",
      transport:
        env.nodeEnv === "development"
          ? { target: "pino-pretty", options: { translateTime: "HH:MM:ss", colorize: true } }
          : undefined,
    },
    bodyLimit: 20 * 1024 * 1024,
    trustProxy: true,
  });

  await mkdir(env.uploadDir, { recursive: true });

  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (request, body, done) => {
      const text = typeof body === "string" ? body : body.toString("utf8");
      request.rawBody = text;
      if (!text) return done(null, {});
      try {
        done(null, JSON.parse(text));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );

  await app.register(cors, {
    origin: env.corsOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  });
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: "1 minute",
  });
  await app.register(fastifyStatic, {
    root: env.uploadDir,
    prefix: "/media/",
    decorateReply: false,
  });
  await app.register(authPlugin);

  // Auditoria de mutações autenticadas bem-sucedidas. O registo é genérico
  // (método + rota + id) para cobrir todas as rotas atuais e futuras; login e
  // registo são auditados explicitamente na rota de auth.
  app.addHook("onResponse", async (request, reply) => {
    if (!AUDITED_METHODS.has(request.method)) return;
    const auth = request.authUser;
    if (!auth) return;
    if (reply.statusCode >= 400) return;

    const path = request.url.split("?")[0] ?? request.url;
    if (path.startsWith("/auth/") || path.startsWith("/webhooks/")) return;

    const route = request.routeOptions?.url ?? path;
    const params = (request.params ?? {}) as Record<string, unknown>;
    const entityId =
      typeof params.id === "string" ? params.id : null;

    await recordAudit(request, {
      tenantId: auth.tenantId,
      userId: auth.sub,
      action: `${request.method} ${route}`,
      entity: route.split("/")[1] || null,
      entityId,
      metadata: {
        method: request.method,
        route,
        statusCode: reply.statusCode,
      },
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const err = error as Error & {
      validation?: unknown;
      statusCode?: number;
    };

    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: "Dados inválidos",
        issues: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
    }
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    if (err.validation) {
      return reply.code(400).send({ error: err.message });
    }
    if (err.statusCode === 401) {
      return reply.code(401).send({ error: "Não autenticado" });
    }
    request.log.error({ err }, "Erro não tratado");
    return reply.code(500).send({ error: "Erro interno do servidor" });
  });

  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({ error: "Rota não encontrada" });
  });

  app.get("/", async () => ({
    name: "CodeZapCRM API",
    version: "0.1.0",
    docs: "/health",
  }));

  await app.register(healthRoutes, { prefix: "/health" });
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(userRoutes, { prefix: "/users" });
  await app.register(contactRoutes, { prefix: "/contacts" });
  await app.register(conversationRoutes, { prefix: "/conversations" });
  await app.register(messageRoutes, { prefix: "/messages" });
  await app.register(agentRoutes, { prefix: "/agents" });
  await app.register(knowledgeRoutes, { prefix: "/knowledge" });
  await app.register(feedbackRoutes, { prefix: "/feedback" });
  await app.register(learningRoutes, { prefix: "/learning" });
  await app.register(quickReplyRoutes, { prefix: "/quick-replies" });
  await app.register(automationRoutes, { prefix: "/automation-rules" });
  await app.register(playbookRoutes, { prefix: "/playbooks" });
  await app.register(wahaRoutes, { prefix: "/waha" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
  await app.register(analyticsRoutes, { prefix: "/analytics" });
  await app.register(escalationRoutes, { prefix: "/escalations" });
  await app.register(eventRoutes, { prefix: "/events" });

  return app;
}
