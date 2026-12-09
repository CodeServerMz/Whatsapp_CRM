/**
 * Regras puras (sem base de dados) para transformar conversas já existentes em
 * pares pergunta/resposta que possam virar FAQs.
 *
 * A ideia: um "turno" começa numa mensagem do cliente e termina na resposta
 * seguinte do humano (author = "agent"). Mensagens do bot não são usadas para
 * evitar que a IA aprenda com as próprias respostas.
 */

export interface HistoryPairCandidate {
  conversationId: string;
  questionMessageId: string | null;
  question: string;
  answer: string;
  askedAt: string | Date;
  answeredAt: string | Date;
}

export interface HistoryPair extends HistoryPairCandidate {
  normalizedQuestion: string;
}

const SHORT_REPLIES = new Set([
  "ok",
  "okay",
  "sim",
  "nao",
  "talvez",
  "obrigado",
  "obrigada",
  "valeu",
  "perfeito",
  "combinado",
  "certo",
  "certo obrigado",
  "boa",
  "bom",
  "fixe",
  "top",
  "👍",
]);

const GREETING_PREFIX =
  /^(oi|ola|bom dia|boa tarde|boa noite|hello|hi|hey|saudacoes|bom dia tudo bem|boa tarde tudo bem|boa noite tudo bem)\b/;

// Uma pergunta útil sobre o negócio normalmente tem "?" ou começa por uma
// palavra interrogativa, ou fala explicitamente de preço/serviço/prazo.
const QUESTION_START =
  /^(quanto|quantos|quanta|quantas|qual|quais|como|onde|quando|quem|porque|por que|o que|que|tem|tens|fazem|faz|pode|podem|consegue|conseguem|aceitam|trabalham|vendem|existe|existem|ha)\b/;

const OFFERING_TERMS =
  /\b(preco|precos|valor|valores|custo|custa|custam|horario|horarios|servico|servicos|entrega|entregam|prazo|prazos|pagamento|pagamentos|funciona|funcionam|funcionar|trabalham|fazem|vendem|aceitam|garantia|suporte|orcamento|mensalidade)\b/;

/** Remove acentos, pontuação e espaços repetidos para comparar perguntas. */
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCount(normalized: string): number {
  return normalized ? normalized.split(" ").length : 0;
}

export function isUsefulQuestion(text: string): boolean {
  const normalized = normalizeQuestion(text);
  if (normalized.length < 8) return false;
  if (!/\p{L}/u.test(normalized)) return false;
  if (SHORT_REPLIES.has(normalized)) return false;

  // "Olá", "Bom dia, tudo bem?" e afins não são perguntas de conhecimento.
  if (GREETING_PREFIX.test(normalized) && wordCount(normalized) <= 7) {
    return false;
  }

  // Evita fragmentos de conversa ("Simm", "Vendo megas", "Marketing digital").
  if (!text.includes("?") && !QUESTION_START.test(normalized)) {
    if (!OFFERING_TERMS.test(normalized)) return false;
  }

  return true;
}

export function isUsefulAnswer(text: string): boolean {
  const normalized = normalizeQuestion(text);
  if (normalized.length < 20) return false;
  if (wordCount(normalized) < 4) return false;
  if (!/\p{L}/u.test(normalized)) return false;
  if (SHORT_REPLIES.has(normalized)) return false;

  // Uma resposta que termina a perguntar é uma contra-pergunta, não uma
  // resposta pronta a aprender (exceto textos longos com CTA no fim).
  if (text.trim().endsWith("?") && normalized.length < 200) return false;

  return true;
}

export function isMeaningfulPair(candidate: HistoryPairCandidate): boolean {
  if (!isUsefulQuestion(candidate.question)) return false;
  if (!isUsefulAnswer(candidate.answer)) return false;
  return true;
}

/**
 * Filtra e deduplica candidatos. Os candidatos devem vir do mais recente para
 * o mais antigo: em caso de pergunta repetida, fica a resposta mais recente.
 */
export function selectHistoryPairs(
  candidates: HistoryPairCandidate[],
  existingQuestions: string[] = [],
  maxPairs = 200,
): HistoryPair[] {
  const existing = new Set(
    existingQuestions.map((question) => normalizeQuestion(question)),
  );
  const seen = new Set<string>();
  const selected: HistoryPair[] = [];

  for (const candidate of candidates) {
    if (selected.length >= maxPairs) break;
    if (!isMeaningfulPair(candidate)) continue;

    const normalizedQuestion = normalizeQuestion(candidate.question);
    if (!normalizedQuestion || seen.has(normalizedQuestion)) continue;
    if (existing.has(normalizedQuestion)) continue;

    seen.add(normalizedQuestion);
    selected.push({ ...candidate, normalizedQuestion });
  }

  return selected;
}
