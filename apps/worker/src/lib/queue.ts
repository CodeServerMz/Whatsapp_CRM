import { Queue } from "bullmq";
import IORedis from "ioredis";

export const QUEUE_NAMES = {
  inbound: "inbound-message",
  outbound: "outbound-message",
  indexDocument: "index-document",
  indexFaq: "index-faq",
  indexExample: "index-example",
} as const;

let connection: IORedis | null = null;
const queues = new Map<string, Queue>();

function getConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(
      process.env.REDIS_URL ?? "redis://localhost:6379",
      { maxRetriesPerRequest: null },
    );
  }
  return connection;
}

function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: getConnection() });
    queues.set(name, queue);
  }
  return queue;
}

export async function enqueue<T extends object>(
  name: string,
  data: T,
): Promise<void> {
  await getQueue(name).add(name, data, {
    attempts: 3,
    backoff: { type: "exponential", delay: 3000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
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
