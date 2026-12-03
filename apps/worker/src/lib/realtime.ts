import IORedis from "ioredis";

const CHANNEL = "codezap:events";

let publisher: IORedis | null = null;

function getPublisher(): IORedis {
  if (!publisher) {
    publisher = new IORedis(
      process.env.REDIS_URL ?? "redis://localhost:6379",
      { maxRetriesPerRequest: null },
    );
  }
  return publisher;
}

export async function publishEvent(
  tenantId: string,
  type: string,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    await getPublisher().publish(
      CHANNEL,
      JSON.stringify({ tenantId, type, data, at: Date.now() }),
    );
  } catch (error) {
    console.warn("[worker] Falha ao publicar evento:", (error as Error).message);
  }
}

export async function closeRealtime(): Promise<void> {
  if (publisher) {
    await publisher.quit();
    publisher = null;
  }
}
