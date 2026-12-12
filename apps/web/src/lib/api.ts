import type { User } from "./types";

export const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3333";

let accessToken: string | null = null;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: HeadersInit;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body,
    credentials: "include",
  });

  if (response.status === 401 && !path.startsWith("/auth/")) {
    const refreshed = await refreshSession();
    if (refreshed) return request<T>(path, options);
  }

  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      data?.error ?? `Erro ${response.status}`,
      response.status,
      data,
    );
  }

  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData) =>
    request<T>(path, { method: "POST", body: form }),
};

export interface SessionPayload {
  accessToken: string;
  user: User;
}

export async function refreshSession(): Promise<SessionPayload | null> {
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    if (!response.ok) {
      accessToken = null;
      return null;
    }
    const data = (await response.json()) as SessionPayload;
    accessToken = data.accessToken;
    return data;
  } catch {
    accessToken = null;
    return null;
  }
}

export async function createEventTicket(): Promise<string | null> {
  try {
    const data = await api.post<{ ticket: string }>("/events/ticket");
    return data.ticket ?? null;
  } catch {
    // Se o access token expirou, tenta refrescar uma vez.
    const refreshed = await refreshSession();
    if (!refreshed) return null;
    try {
      const data = await api.post<{ ticket: string }>("/events/ticket");
      return data.ticket ?? null;
    } catch {
      return null;
    }
  }
}

export function eventsUrl(ticket: string): string {
  return `${API_URL}/events?ticket=${encodeURIComponent(ticket)}`;
}
