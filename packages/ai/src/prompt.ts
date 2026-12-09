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
  multiMessage?: boolean;
}

export function buildSystemPrompt(input: BuildPromptInput): string {
  const { agent, companyName, sources, examples, playbookContext } = input;
  const persona = agent.persona ?? {};
  const lines: string[] = [];

  const company = companyName?.trim() || "a empresa";
  const configuredPrompt = agent.systemPrompt?.trim();
  const basePrompt = configuredPrompt
    ? configuredPrompt
        .replace(/\{\{\s*empresa\s*\}\}/gi, company)
        .replace(/\{\{\s*company\s*\}\}/gi, company)
    : `És o assistente de atendimento da ${company}. Responde em português de Moçambique, de forma clara, simpática e breve.`;

  lines.push(basePrompt);
  lines.push(`Empresa: ${company}`);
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

  if (input.multiMessage) {
    lines.push(
      "O cliente enviou várias mensagens seguidas. Trata-as como um único pedido e responde a tudo numa só mensagem, sem repetir a saudação.",
    );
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
    "Regras de estilo: não repitas as palavras do cliente; se a mensagem for apenas uma saudação, cumprimenta e pergunta como podes ajudar.",
  );
  lines.push(
    "Se as fontes tiverem o preço, o prazo ou a política pedidos, responde diretamente com essa informação; nunca recuses informação que está nas fontes.",
  );
  const greetingExample =
    persona.greeting?.trim() || "Olá! 👋 Como posso ajudar?";
  lines.push(
    `Exemplos de formato:\ncliente: "Olá" -> ${JSON.stringify({
      reply: greetingExample,
      confidence: 0.95,
      handoff: false,
      intent: "saudacao",
      sources: [],
    })}\ncliente: "Obrigado" -> ${JSON.stringify({
      reply: "De nada! Estou aqui para ajudar.",
      confidence: 0.95,
      handoff: false,
      intent: "agradecimento",
      sources: [],
    })}`,
  );

  lines.push(
    'Responde APENAS com um único objeto JSON válido (sem o repetir): {"reply":"texto","confidence":0.0,"handoff":false,"intent":"...","sources":[]}. ' +
      "reply = mensagem curta pronta para WhatsApp; não copies as mensagens do cliente. " +
      "handoff=true apenas se o cliente pedir um humano, estiver insatisfeito, ou se as fontes não tiverem a resposta; se respondeste com informação das fontes, handoff=false.",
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

/**
 * Extrai o primeiro objeto JSON válido de um texto, ignorando conteúdo extra
 * (alguns modelos repetem o objeto várias vezes ou acrescentam texto).
 */
export function extractJsonObject(raw: string): string | null {
  const start = raw.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return raw.slice(start, index + 1);
    }
  }

  return null;
}

function extractReplyLeniently(raw: string): string | null {
  const match = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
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

  const jsonText = extractJsonObject(raw);
  if (jsonText) {
    try {
      const parsed = JSON.parse(jsonText) as {
        reply?: unknown;
        confidence?: unknown;
        handoff?: unknown;
        intent?: unknown;
        sources?: unknown;
      };

      const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
      if (reply) {
        const confidence =
          typeof parsed.confidence === "number"
            ? Math.min(1, Math.max(0, parsed.confidence))
            : 0.6;

        return {
          reply,
          confidence,
          handoff: parsed.handoff === true,
          intent:
            typeof parsed.intent === "string" ? parsed.intent : "desconhecida",
          usedSources: Array.isArray(parsed.sources)
            ? parsed.sources.filter(
                (item): item is string => typeof item === "string",
              )
            : sources.map((source) => source.title),
        };
      }
    } catch {
      // Cai para a extração tolerante abaixo.
    }
  }

  const lenientReply = extractReplyLeniently(raw);
  if (lenientReply?.trim()) {
    return { ...fallback, reply: lenientReply.trim() };
  }

  // Se o modelo tentou devolver JSON mas está inválido, não enviamos JSON
  // em bruto ao cliente: encaminha-se para um humano com resposta vazia.
  if (raw.includes('"reply"') || raw.trimStart().startsWith("{")) {
    return { ...fallback, reply: "", confidence: 0, handoff: true };
  }

  return fallback;
}
