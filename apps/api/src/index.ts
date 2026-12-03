import { closeDb } from "@codezap/database";
import { buildServer } from "./server.js";
import { env } from "./env.js";
import { closeQueues } from "./lib/queue.js";
import { startEventBridge, stopRealtime } from "./lib/realtime.js";

async function main() {
  const app = await buildServer();

  try {
    await startEventBridge();
  } catch (error) {
    app.log.warn(
      { err: error },
      "Não foi possível ligar o bridge de eventos Redis (SSE desativado)",
    );
  }

  try {
    await app.listen({ port: env.port, host: "0.0.0.0" });
    app.log.info(`CodeZapCRM API em http://localhost:${env.port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }

  const shutdown = async (signal: string) => {
    app.log.info(`A encerrar (${signal})...`);
    try {
      await app.close();
      await stopRealtime();
      await closeQueues();
      await closeDb();
    } catch (error) {
      app.log.error({ err: error }, "Erro no shutdown");
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main();
