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
import playbookRoutes from "./routes/playbooks.js";
import wahaRoutes from "./routes/waha.js";
import webhookRoutes from "./routes/webhooks.js";
import analyticsRoutes from "./routes/analytics.js";
import eventRoutes from "./routes/events.js";
import healthRoutes from "./routes/health.js";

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
    origin: [env.webPublicUrl, "http://localhost:5173", "http://127.0.0.1:5173"],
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
  await app.register(playbookRoutes, { prefix: "/playbooks" });
  await app.register(wahaRoutes, { prefix: "/waha" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
  await app.register(analyticsRoutes, { prefix: "/analytics" });
  await app.register(eventRoutes, { prefix: "/events" });

  return app;
}
