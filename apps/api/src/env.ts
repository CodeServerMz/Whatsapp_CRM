import { config } from "dotenv";
import { resolve } from "node:path";

config({ path: resolve(process.cwd(), "../../.env") });
config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Variável de ambiente em falta: ${name}`);
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.API_PORT ?? 3333),
  apiPublicUrl: process.env.API_PUBLIC_URL ?? "http://localhost:3333",
  webPublicUrl: process.env.WEB_PUBLIC_URL ?? "http://localhost:5173",
  databaseUrl: required(
    "DATABASE_URL",
    "postgresql://codezap:codezap@localhost:5432/codezap",
  ),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  jwtSecret: required("JWT_SECRET", "dev-secret-change-me"),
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

export type Env = typeof env;
