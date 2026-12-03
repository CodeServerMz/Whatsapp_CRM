import type { ServerResponse } from "node:http";
import IORedis from "ioredis";
import { env } from "../env.js";

const CHANNEL = "codezap:events";

const clients = new Map<string, Set<ServerResponse>>();

let publisher: IORedis | null = null;
let subscriber: IORedis | null = null;

function getPublisher(): IORedis {
  if (!publisher) {
    publisher = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  }
  return publisher;
}

export function addClient(tenantId: string, response: ServerResponse): void {
  let set = clients.get(tenantId);
  if (!set) {
    set = new Set();
    clients.set(tenantId, set);
  }
  set.add(response);
}

export function removeClient(tenantId: string, response: ServerResponse): void {
  const set = clients.get(tenantId);
  if (!set) return;
  set.delete(response);
  if (set.size === 0) clients.delete(tenantId);
}

export async function publishEvent(
  tenantId: string,
  type: string,
  data: Record<string, unknown>,
): Promise<void> {
  await getPublisher().publish(
    CHANNEL,
    JSON.stringify({ tenantId, type, data, at: Date.now() }),
  );
}

export async function startEventBridge(): Promise<void> {
  if (subscriber) return;
  subscriber = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  await subscriber.subscribe(CHANNEL);
  subscriber.on("message", (_channel, message) => {
    try {
      const parsed = JSON.parse(message) as {
        tenantId: string;
        type: string;
        data: Record<string, unknown>;
      };
      const set = clients.get(parsed.tenantId);
      if (!set) return;
      const payload = `event: ${parsed.type}\ndata: ${JSON.stringify(parsed.data)}\n\n`;
      for (const response of set) {
        response.write(payload);
      }
    } catch {
      /* ignore malformed event */
    }
  });
}

export async function stopRealtime(): Promise<void> {
  for (const set of clients.values()) {
    for (const response of set) response.end();
  }
  clients.clear();
  if (subscriber) {
    await subscriber.quit();
    subscriber = null;
  }
  if (publisher) {
    await publisher.quit();
    publisher = null;
  }
}
