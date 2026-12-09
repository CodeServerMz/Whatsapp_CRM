import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBatchedInboundMessage,
  inboundPlaceholder,
} from "./inbound-batch.js";

test("junta mensagens de texto na ordem recebida", () => {
  const message = buildBatchedInboundMessage([
    { type: "text", body: "Olá" },
    { type: "text", body: "Queria saber os preços" },
    { type: "text", body: "e os horários" },
  ]);

  assert.equal(message, "Olá\nQueria saber os preços\ne os horários");
});

test("ignora espaços em branco e remove itens vazios", () => {
  const message = buildBatchedInboundMessage([
    { type: "text", body: "   " },
    { type: "text", body: "  Primeira  " },
    { type: "text", body: "" },
    { type: "text", body: "Segunda" },
  ]);

  assert.equal(message, "Primeira\nSegunda");
});

test("usa marcador quando a mensagem não tem texto", () => {
  const message = buildBatchedInboundMessage([
    { type: "text", body: "Vê isto" },
    { type: "image", body: "" },
    { type: "audio", body: "  " },
  ]);

  assert.equal(
    message,
    `Vê isto\n${inboundPlaceholder("image")}\n${inboundPlaceholder("audio")}`,
  );
});

test("devolve string vazia quando não há mensagens utilizáveis", () => {
  assert.equal(buildBatchedInboundMessage([]), "");
});
