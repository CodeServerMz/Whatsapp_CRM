import { Worker } from "bullmq";
import IORedis from "ioredis";
import { closeDb } from "@codezap/database";
import { QUEUE_NAMES, closeQueues } from "./lib/queue.js";
import { closeRealtime } from "./lib/realtime.js";
import { processInbound } from "./processors/inbound.js";
import { processOutbound } from "./processors/outbound.js";
import {
  processIndexDocument,
  processIndexExample,
  processIndexFaq,
} from "./processors/indexing.js";

const connection = new IORedis(
  process.env.REDIS_URL ?? "redis://localhost:6379",
  { maxRetriesPerRequest: null },
);

const workers: Worker[] = [];

function create(
  name: string,
  processor: (job: { data: any }) => Promise<void>,
  concurrency = 2,
) {
  const worker = new Worker(name, processor as any, {
    connection,
    concurrency,
  });

  worker.on("completed", (job) => {
    console.log(`[worker:${name}] Job ${job.id} concluído`);
  });
  worker.on("failed", (job, error) => {
    console.error(
      `[worker:${name}] Job ${job?.id} falhou (${job?.attemptsMade} tentativas): ${error.message}`,
    );
  });
  worker.on("error", (error) => {
    console.error(`[worker:${name}] Erro:`, error.message);
  });

  workers.push(worker);
  console.log(`[worker:${name}] à escuta`);
  return worker;
}

create(QUEUE_NAMES.inbound, (job) => processInbound(job.data), 2);
create(QUEUE_NAMES.outbound, (job) => processOutbound(job.data), 2);
create(QUEUE_NAMES.indexDocument, (job) => processIndexDocument(job.data), 1);
create(QUEUE_NAMES.indexFaq, (job) => processIndexFaq(job.data), 1);
create(QUEUE_NAMES.indexExample, (job) => processIndexExample(job.data), 1);

console.log("CodeZapCRM worker iniciado");

const shutdown = async (signal: string) => {
  console.log(`[worker] A encerrar (${signal})...`);
  try {
    await Promise.all(workers.map((worker) => worker.close()));
    await closeQueues();
    await closeRealtime();
    await connection.quit();
    await closeDb();
  } catch (error) {
    console.error("[worker] Erro no shutdown:", error);
  }
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
