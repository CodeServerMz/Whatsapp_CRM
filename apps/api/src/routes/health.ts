import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { db } from "@codezap/database";
import { ollamaHealth } from "@codezap/ai";
import { waha } from "@codezap/waha";

export default async function healthRoutes(app: FastifyInstance) {
  app.get("/", async () => {
    const checks: Record<string, boolean> = { api: true, database: false, ollama: false, waha: false };

    try {
      await db.execute(sql`select 1`);
      checks.database = true;
    } catch {
      checks.database = false;
    }

    checks.ollama = await ollamaHealth();

    try {
      const response = await fetch(`${waha.baseUrl}/ping`, {
        headers: waha.apiKey ? { "X-Api-Key": waha.apiKey } : {},
        signal: AbortSignal.timeout(3000),
      });
      checks.waha = response.ok;
    } catch {
      checks.waha = false;
    }

    const ok = checks.api && checks.database;
    return {
      status: ok ? "ok" : "degraded",
      checks,
      timestamp: new Date().toISOString(),
    };
  });
}
