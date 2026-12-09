import type { RagSource } from "@codezap/shared";

/**
 * Palavras que não ajudam a decidir se uma fonte responde à pergunta.
 */
const STOPWORDS = new Set([
  "a", "as", "o", "os", "um", "uma", "uns", "umas",
  "de", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas",
  "por", "pelo", "pela", "pelos", "pelas", "para", "com", "sem",
  "que", "qual", "quais", "quanto", "quantos", "quanta", "quantas",
  "como", "onde", "quando", "quem", "e", "ou", "se", "ja", "mais", "menos",
  "meu", "minha", "meus", "minhas", "teu", "tua", "teus", "tuas",
  "seu", "sua", "seus", "suas", "nosso", "nossa", "nossos", "nossas",
  "vosso", "vossa", "vossos", "vossas", "eu", "tu", "ele", "ela",
  "voce", "voces", "eles", "elas", "ser", "esta", "estao", "foi", "sao",
  "tem", "ter", "ha", "isso", "isto", "aquele", "aquela", "ao", "aos",
  "ate", "tambem", "muito", "muita", "pode", "podem", "posso",
]);

/**
 * Normaliza sinónimos comuns para que "preço" encontre "custa"/"valor",
 * "serviços" encontre "prestam", etc. Isto evita falsos negativos quando o
 * cliente usa uma palavra diferente da FAQ.
 */
const SYNONYMS: Record<string, string> = {
  preco: "preco",
  precos: "preco",
  custa: "preco",
  custam: "preco",
  custo: "preco",
  custos: "preco",
  valor: "preco",
  valores: "preco",
  horario: "horario",
  horarios: "horario",
  hora: "horario",
  horas: "horario",
  morada: "localizacao",
  endereco: "localizacao",
  localizacao: "localizacao",
  fica: "localizacao",
  ficam: "localizacao",
  servico: "servico",
  servicos: "servico",
  presta: "servico",
  prestam: "servico",
  oferece: "servico",
  oferecem: "servico",
  funcionamento: "funcionamento",
  funciona: "funcionamento",
  funcionam: "funcionamento",
  prazo: "prazo",
  prazos: "prazo",
  entrega: "prazo",
  entregas: "prazo",
  demora: "prazo",
  demoram: "prazo",
  disponivel: "disponibilidade",
  disponibilidade: "disponibilidade",
  stock: "disponibilidade",
  anuncio: "anuncio",
  anuncios: "anuncio",
  publicidade: "anuncio",
  publicidades: "anuncio",
  publicacao: "publicacao",
  publicacoes: "publicacao",
};

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token))
    .map((token) => SYNONYMS[token] ?? token);

  return new Set(tokens);
}

/**
 * Indica se pelo menos uma das fontes partilha uma palavra relevante com a
 * pergunta. É uma rede de segurança para perguntas factuais: se nada bater,
 * é preferível encaminhar para um humano do que deixar o modelo inventar.
 */
export function sourcesCoverQuery(
  query: string,
  sources: RagSource[],
): boolean {
  if (sources.length === 0) return false;

  const queryTokens = tokenize(query);
  if (queryTokens.size === 0) return true;

  return sources.some((source) => {
    const sourceTokens = tokenize(`${source.title} ${source.content}`);
    for (const token of queryTokens) {
      if (sourceTokens.has(token)) return true;
    }
    return false;
  });
}
