import { createHmac, timingSafeEqual } from "node:crypto";

export interface WahaClientOptions {
  baseUrl?: string;
  apiKey?: string;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface WahaSession {
  name: string;
  status: string;
  me?: { id: string; pushName?: string } | null;
  config?: Record<string, unknown>;
  engine?: Record<string, unknown> | string;
}

export interface WahaWebhookConfig {
  url: string;
  events: string[];
  hmac?: { key: string };
  retries?: {
    policy: "constant" | "linear" | "exponential";
    delaySeconds: number;
    attempts: number;
  };
  customHeaders?: { name: string; value: string }[];
}

export interface CreateWahaSessionInput {
  name: string;
  metadata?: Record<string, string>;
  webhooks?: WahaWebhookConfig[];
  start?: boolean;
}

export interface WahaSendTextInput {
  session: string;
  chatId: string;
  text: string;
  reply_to?: string;
  linkPreview?: boolean;
}

export class WahaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = "WahaError";
  }
}

export class WahaClient {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly webhookUrl: string;
  readonly webhookSecret: string;

  constructor(options: WahaClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.WAHA_BASE_URL ?? "http://localhost:3000").replace(
      /\/$/,
      "",
    );
    this.apiKey = options.apiKey ?? process.env.WAHA_API_KEY ?? "";
    this.webhookUrl = options.webhookUrl ?? process.env.WAHA_WEBHOOK_URL ?? "";
    this.webhookSecret =
      options.webhookSecret ?? process.env.WAHA_WEBHOOK_SECRET ?? "";
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.apiKey) headers.set("X-Api-Key", this.apiKey);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const text = await response.text();
    if (!response.ok) {
      throw new WahaError(
        `WAHA ${init.method ?? "GET"} ${path} falhou (${response.status})`,
        response.status,
        text,
      );
    }

    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }

  async listSessions(): Promise<WahaSession[]> {
    return this.request<WahaSession[]>("/api/sessions");
  }

  async getSession(name: string): Promise<WahaSession> {
    return this.request<WahaSession>(`/api/sessions/${encodeURIComponent(name)}`);
  }

  async getMe(name: string): Promise<{ id: string; pushName?: string }> {
    return this.request(`/api/sessions/${encodeURIComponent(name)}/me`);
  }

  async createSession(input: CreateWahaSessionInput): Promise<WahaSession> {
    const webhooks =
      input.webhooks ??
      (this.webhookUrl
        ? [
            {
              url: this.webhookUrl,
              events: [
                "message",
                "message.any",
                "message.ack",
                "session.status",
              ],
              ...(this.webhookSecret
                ? { hmac: { key: this.webhookSecret } }
                : {}),
              retries: {
                policy: "exponential" as const,
                delaySeconds: 2,
                attempts: 8,
              },
            },
          ]
        : undefined);

    return this.request<WahaSession>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: input.name,
        start: input.start ?? true,
        config: {
          metadata: input.metadata ?? {},
          webhooks,
          ignore: { status: true, channels: true, broadcast: true },
        },
      }),
    });
  }

  async startSession(name: string) {
    return this.request(`/api/sessions/${encodeURIComponent(name)}/start`, {
      method: "POST",
    });
  }

  async stopSession(name: string) {
    return this.request(`/api/sessions/${encodeURIComponent(name)}/stop`, {
      method: "POST",
    });
  }

  async restartSession(name: string) {
    return this.request(`/api/sessions/${encodeURIComponent(name)}/restart`, {
      method: "POST",
    });
  }

  async logoutSession(name: string) {
    return this.request(`/api/sessions/${encodeURIComponent(name)}/logout`, {
      method: "POST",
    });
  }

  async deleteSession(name: string) {
    return this.request(`/api/sessions/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  }

  async requestPairingCode(
    name: string,
    phoneNumber: string,
  ): Promise<{ code: string }> {
    return this.request<{ code: string }>(
      `/api/${encodeURIComponent(name)}/auth/request-code`,
      {
        method: "POST",
        body: JSON.stringify({ phoneNumber }),
      },
    );
  }

  async getQr(name: string): Promise<{ mimetype: string; data: string }> {
    const response = await fetch(
      `${this.baseUrl}/api/${encodeURIComponent(name)}/auth/qr`,
      {
        method: "GET",
        headers: {
          "X-Api-Key": this.apiKey,
          Accept: "image/png",
        },
      },
    );

    if (response.ok) {
      const array = await response.arrayBuffer();
      return {
        mimetype: response.headers.get("content-type") ?? "image/png",
        data: Buffer.from(array).toString("base64"),
      };
    }

    const text = await response.text();
    try {
      const parsed = JSON.parse(text) as { mimetype?: string; data?: string };
      if (parsed.data) {
        return {
          mimetype: parsed.mimetype ?? "image/png",
          data: parsed.data.replace(/^data:[^;]+;base64,/, ""),
        };
      }
    } catch {
      /* ignore */
    }
    throw new WahaError("Não foi possível obter o QR Code", response.status, text);
  }

  async sendText(input: WahaSendTextInput) {
    return this.request<{ id?: string }>("/api/sendText", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async sendImage(input: {
    session: string;
    chatId: string;
    file: { url?: string; data?: string; mimetype: string; filename?: string };
    caption?: string;
  }) {
    return this.request<{ id?: string }>("/api/sendImage", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async sendFile(input: {
    session: string;
    chatId: string;
    file: { url?: string; data?: string; mimetype: string; filename: string };
    caption?: string;
  }) {
    return this.request<{ id?: string }>("/api/sendFile", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async sendSeen(session: string, chatId: string, messageIds?: string[]) {
    return this.request("/api/sendSeen", {
      method: "POST",
      body: JSON.stringify({ session, chatId, messageIds }),
    });
  }

  async startTyping(session: string, chatId: string) {
    return this.request("/api/startTyping", {
      method: "POST",
      body: JSON.stringify({ session, chatId }),
    });
  }

  async stopTyping(session: string, chatId: string) {
    return this.request("/api/stopTyping", {
      method: "POST",
      body: JSON.stringify({ session, chatId }),
    });
  }

  async downloadMedia(url: string): Promise<{ buffer: Buffer; contentType: string }> {
    const absolute = url.startsWith("http") ? url : `${this.baseUrl}${url}`;
    const response = await fetch(absolute, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!response.ok) {
      throw new WahaError("Falha ao baixar mídia", response.status, await response.text());
    }
    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
    };
  }
}

export function verifyWahaWebhook(
  rawBody: string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export const waha = new WahaClient();
