import assert from "node:assert/strict";
import { test } from "node:test";
import { extractJsonObject, parseAiReply } from "./prompt.js";

const sources = [
  { id: "1", title: "FAQ: Planos", content: "Temos três planos.", score: 0.9, kind: "faq" as const },
];

test("extrai o primeiro objeto JSON e ignora conteúdo extra", () => {
  assert.equal(
    extractJsonObject('lixo {"reply":"olá","handoff":false} mais lixo'),
    '{"reply":"olá","handoff":false}',
  );
});

test("lida com chavetas dentro de strings", () => {
  assert.equal(
    extractJsonObject('{"reply":"usa {assim}","handoff":false}'),
    '{"reply":"usa {assim}","handoff":false}',
  );
});

test("faz parse de uma resposta JSON válida", () => {
  const parsed = parseAiReply(
    '{"reply":"Temos três planos.","confidence":0.9,"handoff":false,"intent":"planos","sources":[]}',
    sources,
  );

  assert.equal(parsed.reply, "Temos três planos.");
  assert.equal(parsed.confidence, 0.9);
  assert.equal(parsed.handoff, false);
  assert.equal(parsed.intent, "planos");
});

test("faz parse quando o modelo repete o JSON várias vezes", () => {
  const repeated =
    '{"reply":"Temos três planos.","confidence":0.8,"handoff":false}' +
    '{"reply":"Temos três planos.","confidence":0.8,"handoff":false}';

  const parsed = parseAiReply(repeated, sources);
  assert.equal(parsed.reply, "Temos três planos.");
  assert.equal(parsed.handoff, false);
});

test("não devolve JSON inválido ao cliente; encaminha para humano", () => {
  const parsed = parseAiReply('{"reply":"cortado no meio', sources);
  assert.equal(parsed.reply, "");
  assert.equal(parsed.handoff, true);
});

test("mantém texto simples como resposta quando não há JSON", () => {
  const parsed = parseAiReply("Olá, como posso ajudar?", sources);
  assert.equal(parsed.reply, "Olá, como posso ajudar?");
  assert.equal(parsed.handoff, false);
});
