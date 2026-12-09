import assert from "node:assert/strict";
import { test } from "node:test";
import type { RagSource } from "@codezap/shared";
import { sourcesCoverQuery } from "./grounding.js";

function source(title: string, content: string): RagSource {
  return { id: title, title, content, score: 0.8, kind: "faq" };
}

const pricing = source(
  "FAQ: Quanto custa a gestão de anúncios?",
  "A configuração inicial custa 2.500 MT. Cada nova publicação custa 1.500 MT.",
);
const services = source(
  "FAQ: Quais são os serviços da Code Server MZ?",
  "Criação, configuração e gestão de anúncios pagos no Facebook e Instagram.",
);
const duration = source(
  "FAQ: Quanto tempo dura cada publicação?",
  "Cada publicação dura 1 semana.",
);

test("aceita uma fonte que partilha palavras com a pergunta", () => {
  assert.equal(
    sourcesCoverQuery("Quanto custa a gestão de anúncios?", [pricing]),
    true,
  );
});

test("aceita sinónimos como preço/custa e serviços/prestam", () => {
  assert.equal(sourcesCoverQuery("Qual é o preço?", [pricing]), true);
  assert.equal(sourcesCoverQuery("Que serviços prestam?", [services]), true);
});

test("rejeita horário quando nenhuma fonte fala de horário", () => {
  assert.equal(
    sourcesCoverQuery("Qual é o vosso horário?", [pricing, services, duration]),
    false,
  );
});

test("rejeita localização quando nenhuma fonte fala de morada", () => {
  assert.equal(sourcesCoverQuery("Onde ficam?", [pricing, services]), false);
});

test("devolve false quando não há fontes", () => {
  assert.equal(sourcesCoverQuery("Quanto custa?", []), false);
});

test("perguntas só com palavras vazias não bloqueiam", () => {
  assert.equal(sourcesCoverQuery("Qual é?", [pricing]), true);
});
