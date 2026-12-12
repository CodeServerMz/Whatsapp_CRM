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
import { processHistorySync } from "./processors/history-sync.js";
import { processLearnHistory } from "./processors/history-learning.js";
import { processEscalationNotify } from "./processors/escalation.js";
import { processEscalationSla } from "./processors/escalation-sla.js";
import { startMaintenance, stopMaintenance } from "./lib/maintenance.js";
import { startFollowUps, stopFollowUps } from "./lib/follow-up.js";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

const workers: Worker[] = [];
const connections: IORedis[] = [];

function create(
  name: string,
  processor: (job: {
    data: any;
    attemptsMade?: number;
    opts?: { attempts?: number };
  }) => Promise<void>,
  concurrency = 2,
) {
  // BullMQ usa comandos bloqueantes no Worker: cada worker precisa da sua
  // própria conexão Redis para não bloquear os restantes.
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  connections.push(connection);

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

create(
  QUEUE_NAMES.inbound,
  (job) =>
    processInbound(job.data, {
      attempt: (job.attemptsMade ?? 0) + 1,
      maxAttempts: job.opts?.attempts ?? 1,
    }),
  2,
);
create(
  QUEUE_NAMES.outbound,
  (job) =>
    processOutbound(job.data, {
      attempt: (job.attemptsMade ?? 0) + 1,
      maxAttempts: job.opts?.attempts ?? 1,
    }),
  2,
);
create(QUEUE_NAMES.indexDocument, (job) => processIndexDocument(job.data), 1);
create(QUEUE_NAMES.indexFaq, (job) => processIndexFaq(job.data), 1);
create(QUEUE_NAMES.indexExample, (job) => processIndexExample(job.data), 1);
create(QUEUE_NAMES.historySync, (job) => processHistorySync(job.data), 1);
create(QUEUE_NAMES.learnHistory, (job) => processLearnHistory(job.data), 1);
create(QUEUE_NAMES.escalationNotify, (job) => processEscalationNotify(job.data), 1);
create(QUEUE_NAMES.escalationSla, (job) => processEscalationSla(job.data), 1);

startMaintenance();
startFollowUps();

console.log("CodeZapCRM worker iniciado");

const shutdown = async (signal: string) => {
  console.log(`[worker] A encerrar (${signal})...`);
  try {
    stopMaintenance();
    stopFollowUps();
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all(connections.map((conn) => conn.quit()));
    await closeQueues();
    await closeRealtime();
    await closeDb();
  } catch (error) {
    console.error("[worker] Erro no shutdown:", error);
  }
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
