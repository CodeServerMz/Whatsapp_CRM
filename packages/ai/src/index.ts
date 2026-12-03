import type { AiReply, RagSource } from "@codezap/shared";
import { HANDOFF_KEYWORDS } from "@codezap/shared";
import { ollamaChat, type OllamaMessage } from "./ollama.js";
import {
  buildMessages,
  parseAiReply,
  type AgentPromptConfig,
  type LearningExamplePrompt,
} from "./prompt.js";

export * from "./ollama.js";
export * from "./prompt.js";
export * from "./rag.js";

export interface GenerateReplyInput {
  agent: AgentPromptConfig;
  companyName: string;
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  sources: RagSource[];
  examples: LearningExamplePrompt[];
  playbookContext?: string | null;
}

export interface GenerateReplyOutput extends AiReply {
  raw: string;
  model: string;
  latencyMs: number;
}

export function shouldHandoffByKeyword(message: string): boolean {
  const normalized = message.toLowerCase();
  return HANDOFF_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

const FACTUAL_KEYWORDS = [
  "horário",
  "horario",
  "preço",
  "preco",
  "custo",
  "valor",
  "morada",
  "endereço",
  "endereco",
  "aberto",
  "aberta",
  "fechado",
  "funcionamento",
  "entrega",
  "prazo",
  "stock",
  "disponível",
  "disponivel",
  "how much",
  "price",
  "cost",
  "open",
  "hours",
  "schedule",
  "address",
  "location",
  "delivery",
  "available",
];

export function isFactualQuestion(message: string): boolean {
  const normalized = message.toLowerCase();
  return FACTUAL_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

export async function generateReply(
  input: GenerateReplyInput,
): Promise<GenerateReplyOutput> {
  const model = input.agent.model ?? process.env.OLLAMA_CHAT_MODEL ?? "qwen2.5:1.5b-instruct";
  const startedAt = Date.now();

  const messages: OllamaMessage[] = buildMessages({
    agent: input.agent,
    companyName: input.companyName,
    sources: input.sources,
    examples: input.examples,
    history: input.history,
    message: input.message,
    playbookContext: input.playbookContext,
  });

  const raw = await ollamaChat(messages, {
    model,
    temperature: input.agent.temperature,
    maxTokens: input.agent.maxTokens,
    json: true,
  });

  const parsed = parseAiReply(raw, input.sources);

  if (shouldHandoffByKeyword(input.message)) {
    parsed.handoff = true;
  }

  if (input.sources.length === 0 && isFactualQuestion(input.message)) {
    parsed.handoff = true;
    parsed.confidence = Math.min(parsed.confidence, 0.4);
    if (parsed.reply) {
      parsed.reply =
        "Não tenho essa informação confirmada. Vou encaminhar para um humano.";
    }
  }

  if (!parsed.reply) {
    parsed.handoff = true;
    parsed.confidence = 0;
  }

  if (parsed.usedSources.length === 0) {
    parsed.usedSources = input.sources.map((source) => source.title);
  }

  return {
    ...parsed,
    raw,
    model,
    latencyMs: Date.now() - startedAt,
  };
}
