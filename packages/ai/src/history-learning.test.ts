import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeQuestion,
  selectHistoryPairs,
  type HistoryPairCandidate,
} from "./history-learning.js";

const pair = (
  question: string,
  answer: string,
  overrides: Partial<HistoryPairCandidate> = {},
): HistoryPairCandidate => ({
  conversationId: "conversation-1",
  questionMessageId: "message-1",
  question,
  answer,
  askedAt: new Date("2026-12-01T10:00:00Z"),
  answeredAt: new Date("2026-12-01T10:05:00Z"),
  ...overrides,
});

test("normalizeQuestion remove acentos, pontuação e espaços", () => {
  assert.equal(
    normalizeQuestion("  Olá!! Qual é o PREÇO do website? "),
    "ola qual e o preco do website",
  );
});

test("descarta saudações, respostas curtas e mensagens sem letras", () => {
  const pairs = selectHistoryPairs([
    pair("Olá", "Bom dia, tudo bem?"),
    pair("Bom dia", "Como posso ajudar?"),
    pair("ok", "Perfeito, obrigado"),
    pair("123 456", "😀😀😀"),
    pair("Quanto custa uma loja online?", "O pacote base começa nos 15.000 MZN."),
  ]);
  assert.equal(pairs.length, 1);
  assert.match(pairs[0]!.question, /loja online/);
});

test("deduplica perguntas equivalentes e ignora as já existentes", () => {
  const pairs = selectHistoryPairs(
    [
      pair("Quanto custa uma loja online?", "Começa nos 15.000 MZN."),
      pair("Quanto custa uma loja online", "Outra resposta qualquer."),
      pair("Fazem websites?", "Sim, fazemos websites e lojas online."),
    ],
    ["Fazem websites"],
  );
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]!.normalizedQuestion, "quanto custa uma loja online");
  assert.equal(pairs[0]!.answer, "Começa nos 15.000 MZN.");
});

test("respeita o limite máximo de pares", () => {  const pairs = selectHistoryPairs(
    [
      pair("Pergunta número um sobre o serviço?", "Esta é a primeira resposta detalhada."),
      pair("Pergunta número dois sobre o serviço?", "Esta é a segunda resposta detalhada."),
      pair("Pergunta número três sobre o serviço?", "Esta é a terceira resposta detalhada."),
    ],
    [],
    2,
  );
  assert.equal(pairs.length, 2);
});

test("descarta fragmentos de conversa que não são perguntas", () => {
  const pairs = selectHistoryPairs([
    pair("Simm", "Adicione me no grupo de megas, esta no WhatsApp nem?"),
    pair("Vendo megas", "Queres ter mais pessoas no grupo?"),
    pair("Marketing digital", "Queres promover o teu trabalho de marketing?"),
    pair("Quanto custa o serviço?", "São 2500 no início e 1500 por publicação."),
    pair("Como funciona", "Fazemos configuração, flyer e publicação por uma semana."),
  ]);
  assert.deepEqual(
    pairs.map((item) => item.question),
    ["Quanto custa o serviço?", "Como funciona"],
  );
});

test("descarta respostas que são contra-perguntas curtas", () => {
  const pairs = selectHistoryPairs([
    pair("Tens página no Facebook?", "Já tens página no Facebook?"),
  ]);
  assert.equal(pairs.length, 0);
});
