import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../env.js";

export const QUEUE_NAMES = {
  inbound: "inbound-message",
  outbound: "outbound-message",
  indexDocument: "index-document",
  indexFaq: "index-faq",
  indexExample: "index-example",
  historySync: "sync-history",
  learnHistory: "learn-history",
  escalationNotify: "escalation-notify",
  escalationSla: "escalation-sla",
} as const;

let connection: IORedis | null = null;
const queues = new Map<string, Queue>();

export function getRedisConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }
  return connection;
}

export function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: getRedisConnection() });
    queues.set(name, queue);
  }
  return queue;
}

export async function enqueue<T extends object>(
  name: string,
  data: T,
  options?: { jobId?: string; delayMs?: number; replaceExisting?: boolean },
): Promise<void> {
  const queue = getQueue(name);

  // Permite reenfileirar uma mensagem já tentada (ex.: reaprovar uma mensagem
  // que falhou). Sem remover o job antigo, o BullMQ ignoraria o mesmo jobId.
  if (options?.jobId && options.replaceExisting) {
    const existing = await queue.getJob(options.jobId).catch(() => undefined);
    if (existing) {
      const state = await existing.getState().catch(() => "unknown");
      if (state !== "active") {
        await existing.remove().catch(() => undefined);
      }
    }
  }

  await queue.add(name, data, {
    attempts: 3,
    backoff: { type: "exponential", delay: 3000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
    ...(options?.jobId ? { jobId: options.jobId } : {}),
    ...(options?.delayMs && options.delayMs > 0
      ? { delay: options.delayMs }
      : {}),
  });
}

export async function closeQueues(): Promise<void> {
  for (const queue of queues.values()) await queue.close();
  queues.clear();
  if (connection) {
    await connection.quit();
    connection = null;
  }
}
