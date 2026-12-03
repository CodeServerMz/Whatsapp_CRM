export interface OllamaMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OllamaChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  numCtx?: number;
  json?: boolean;
}

export class OllamaError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "OllamaError";
  }
}

const baseUrl = () =>
  (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(/\/$/, "");

const chatModel = () =>
  process.env.OLLAMA_CHAT_MODEL ?? "qwen2.5:1.5b-instruct";

const embedModel = () =>
  process.env.OLLAMA_EMBED_MODEL ?? "nomic-embed-text";

export async function ollamaChat(
  messages: OllamaMessage[],
  options: OllamaChatOptions = {},
): Promise<string> {
  const response = await fetch(`${baseUrl()}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model ?? chatModel(),
      messages,
      stream: true,
      keep_alive: process.env.OLLAMA_KEEP_ALIVE ?? "10m",
      ...(options.json ? { format: "json" } : {}),
      options: {
        temperature: options.temperature ?? 0.3,
        num_predict: options.maxTokens ?? 600,
        num_ctx: options.numCtx ?? Number(process.env.OLLAMA_NUM_CTX ?? 1024),
      },
    }),
  });

  if (!response.ok) {
    throw new OllamaError(
      `Ollama falhou (${response.status}). Verifique OLLAMA_BASE_URL e se o modelo existe.`,
      response.status,
    );
  }

  if (!response.body) {
    const data = (await response.json()) as {
      message?: { content?: string };
      response?: string;
    };
    return data.message?.content ?? data.response ?? "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";

  const consume = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    const data = JSON.parse(trimmed) as {
      error?: string;
      done?: boolean;
      message?: { content?: string };
      response?: string;
    };
    if (data.error) throw new OllamaError(data.error);
    content += data.message?.content ?? data.response ?? "";
    return data.done === true;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (consume(line)) return content;
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) consume(buffer);
  return content;
}

export async function ollamaEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await fetch(`${baseUrl()}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: embedModel(),
      input: texts,
    }),
  });

  if (response.ok) {
    const data = (await response.json()) as { embeddings?: number[][] };
    if (data.embeddings?.length) return data.embeddings;
  }

  const results: number[][] = [];
  for (const text of texts) {
    const legacy = await fetch(`${baseUrl()}/api/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: embedModel(), prompt: text }),
    });
    if (!legacy.ok) {
      throw new OllamaError(
        `Falha ao gerar embeddings (${legacy.status}). Configure OLLAMA_EMBED_MODEL.`,
        legacy.status,
      );
    }
    const data = (await legacy.json()) as { embedding?: number[] };
    if (!data.embedding) throw new OllamaError("Embedding vazio devolvido pelo Ollama");
    results.push(data.embedding);
  }
  return results;
}

export async function ollamaEmbedOne(text: string): Promise<number[]> {
  const [embedding] = await ollamaEmbed([text]);
  if (!embedding) throw new OllamaError("Embedding vazio devolvido pelo Ollama");
  return embedding;
}

export async function ollamaHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl()}/api/tags`);
    return response.ok;
  } catch {
    return false;
  }
}
