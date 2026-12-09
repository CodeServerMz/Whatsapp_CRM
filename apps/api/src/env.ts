import { config } from "dotenv";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), "../../.env") });
config();

const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

const DEV_JWT_SECRET = "dev-secret-change-me";

function read(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Variável de ambiente em falta: ${name}`);
  return value;
}

const webPublicUrl = process.env.WEB_PUBLIC_URL ?? "http://localhost:5173";
const extraOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// Origens permitidas para CORS/SSE. Os localhost só entram fora de produção.
const corsOrigins = [
  webPublicUrl,
  ...extraOrigins,
  ...(isProduction
    ? []
    : ["http://localhost:5173", "http://127.0.0.1:5173"]),
].filter((origin, index, list) => origin && list.indexOf(origin) === index);

export const env = {
  nodeEnv,
  isProduction,
  port: Number(process.env.API_PORT ?? 3333),
  apiPublicUrl: process.env.API_PUBLIC_URL ?? "http://localhost:3333",
  webPublicUrl,
  corsOrigins,
  databaseUrl: read(
    "DATABASE_URL",
    isProduction ? undefined : "postgresql://codezap:codezap@localhost:5432/codezap",
  ),
  redisUrl: read(
    "REDIS_URL",
    isProduction ? undefined : "redis://localhost:6379",
  ),
  jwtSecret: process.env.JWT_SECRET ?? (isProduction ? "" : DEV_JWT_SECRET),
  jwtAccessTtl: process.env.JWT_ACCESS_TTL ?? "15m",
  jwtRefreshTtl: process.env.JWT_REFRESH_TTL ?? "30d",
  uploadDir: resolve(process.cwd(), process.env.UPLOAD_DIR ?? "../../uploads"),
  wahaBaseUrl: process.env.WAHA_BASE_URL ?? "http://localhost:3000",
  wahaApiKey: process.env.WAHA_API_KEY ?? "",
  wahaWebhookSecret: process.env.WAHA_WEBHOOK_SECRET ?? "",
  wahaDefaultEngine: process.env.WAHA_DEFAULT_ENGINE ?? "NOWEB",
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
  ollamaChatModel: process.env.OLLAMA_CHAT_MODEL ?? "qwen2.5:1.5b-instruct",
  ollamaEmbedModel: process.env.OLLAMA_EMBED_MODEL ?? "nomic-embed-text",
};

const INSECURE_JWT_SECRETS = new Set([
  DEV_JWT_SECRET,
  "troque-este-segredo-em-producao",
  "secret",
  "changeme",
]);

/**
 * Em produção não aceitamos defaults inseguros: é preferível a API não arrancar
 * do que servir tráfego com segredos conhecidos ou webhooks sem assinatura.
 */
function assertProductionConfig(): void {
  if (!isProduction) return;

  const problems: string[] = [];

  if (
    !process.env.JWT_SECRET ||
    INSECURE_JWT_SECRETS.has(env.jwtSecret) ||
    env.jwtSecret.length < 32
  ) {
    problems.push(
      "JWT_SECRET: define um segredo aleatório com pelo menos 32 caracteres",
    );
  }
  if (!process.env.DATABASE_URL) {
    problems.push("DATABASE_URL: obrigatório em produção");
  }
  if (!process.env.REDIS_URL) {
    problems.push("REDIS_URL: obrigatório em produção");
  }
  if (!env.wahaApiKey) {
    problems.push("WAHA_API_KEY: obrigatório em produção");
  }
  if (!env.wahaWebhookSecret || env.wahaWebhookSecret.length < 16) {
    problems.push(
      "WAHA_WEBHOOK_SECRET: obrigatório e com pelo menos 16 caracteres em produção",
    );
  }
  if (
    !process.env.WEB_PUBLIC_URL ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(env.webPublicUrl)
  ) {
    problems.push(
      "WEB_PUBLIC_URL: define o domínio público do frontend (não localhost)",
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `Configuração de produção inválida:\n - ${problems.join("\n - ")}`,
    );
  }
}

assertProductionConfig();

export type Env = typeof env;
