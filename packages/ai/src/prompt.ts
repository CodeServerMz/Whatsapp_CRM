import type { AiReply, RagSource } from "@codezap/shared";
import type { OllamaMessage } from "./ollama.js";

export interface AgentPromptConfig {
  name: string;
  systemPrompt: string;
  persona?: Record<string, string> | null;
  handoffRules?: string | null;
  guardrails?: string | null;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LearningExamplePrompt {
  input: string;
  idealOutput: string;
}

export interface BuildPromptInput {
  agent: AgentPromptConfig;
  companyName: string;
  sources: RagSource[];
  examples: LearningExamplePrompt[];
  history: { role: "user" | "assistant"; content: string }[];
  message: string;
  playbookContext?: string | null;
}

export function buildSystemPrompt(input: BuildPromptInput): string {
  const { agent, companyName, sources, examples, playbookContext } = input;
  const persona = agent.persona ?? {};
  const lines: string[] = [];

  lines.push(
    agent.systemPrompt?.trim() ||
      `És o assistente de atendimento da ${companyName}. Responde em português de Moçambique, de forma clara, simpática e breve.`,
  );
  lines.push(`Empresa: ${companyName}`);
  lines.push(
    `Tom: ${persona.tone ?? "simpático e profissional"}; idioma: ${persona.language ?? "pt-MZ"}.`,
  );
  if (persona.greeting) lines.push(`Saudação: ${persona.greeting}`);
  if (persona.signature) lines.push(`Assinatura: ${persona.signature}`);
  if (persona.restrictions) lines.push(`Restrições: ${persona.restrictions}`);
  if (agent.guardrails?.trim()) {
    lines.push(`Guardrails: ${agent.guardrails.trim()}`);
  }
  if (agent.handoffRules?.trim()) {
    lines.push(`Encaminhamento: ${agent.handoffRules.trim()}`);
  }
  if (playbookContext?.trim()) {
    lines.push(`Playbook: ${playbookContext.trim()}`);
  }

  if (sources.length > 0) {
    const knowledge = sources
      .slice(0, 3)
      .map(
        (source, index) =>
          `[${index + 1}] ${source.title}: ${source.content.slice(0, 600)}`,
      )
      .join("\n");
    lines.push(`Base de conhecimento (fonte de verdade):\n${knowledge}`);
    lines.push("Usa apenas esta informação; não inventes.");
  } else {
    lines.push("Sem informação na base de conhecimento. Se não souberes, handoff=true.");
  }

  if (examples.length > 0) {
    const examplesText = examples
      .slice(0, 2)
      .map(
        (example, index) =>
          `Exemplo ${index + 1}: cliente: ${example.input.slice(0, 300)} | resposta: ${example.idealOutput.slice(0, 300)}`,
      )
      .join("\n");
    lines.push(`Exemplos:\n${examplesText}`);
  }

  lines.push(
    'Responde APENAS com JSON: {"reply":"texto","confidence":0.0,"handoff":false,"intent":"...","sources":[]}. ' +
      "reply = mensagem curta pronta para WhatsApp; handoff=true se pedirem humano ou faltar informação.",
  );

  return lines.join("\n");
}

export function buildMessages(input: BuildPromptInput): OllamaMessage[] {
  return [
    { role: "system", content: buildSystemPrompt(input) },
    ...input.history.map((item) => ({
      role: item.role,
      content: item.content,
    })),
    { role: "user", content: input.message },
  ];
}

export function parseAiReply(
  raw: string,
  sources: RagSource[],
): AiReply {
  const fallback: AiReply = {
    reply: raw.trim(),
    confidence: 0.5,
    handoff: false,
    intent: "desconhecida",
    usedSources: [],
  };

  if (!raw.trim()) {
    return { ...fallback, reply: "", confidence: 0, handoff: true };
  }

  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return fallback;

  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      reply?: unknown;
      confidence?: unknown;
      handoff?: unknown;
      intent?: unknown;
      sources?: unknown;
    };

    const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    if (!reply) return fallback;

    const confidence =
      typeof parsed.confidence === "number"
        ? Math.min(1, Math.max(0, parsed.confidence))
        : 0.6;

    return {
      reply,
      confidence,
      handoff: parsed.handoff === true,
      intent: typeof parsed.intent === "string" ? parsed.intent : "desconhecida",
      usedSources: Array.isArray(parsed.sources)
        ? parsed.sources.filter((item): item is string => typeof item === "string")
        : sources.map((source) => source.title),
    };
  } catch {
    return fallback;
  }
}
