import { createHmac } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyWahaWebhook } from "./index.js";

const secret = "segredo-de-teste";
const body = JSON.stringify({ event: "message", session: "demo" });

function sign(payload: string, key = secret, algorithm = "sha512") {
  return createHmac(algorithm, key).update(payload).digest("hex");
}

test("aceita uma assinatura HMAC sha512 válida", () => {
  assert.equal(verifyWahaWebhook(body, sign(body), secret), true);
});

test("rejeita assinatura com segredo errado", () => {
  assert.equal(verifyWahaWebhook(body, sign(body, "outro"), secret), false);
});

test("rejeita assinatura com algoritmo errado", () => {
  assert.equal(verifyWahaWebhook(body, sign(body, secret, "sha256"), secret), false);
});

test("rejeita assinatura ausente ou segredo vazio", () => {
  assert.equal(verifyWahaWebhook(body, undefined, secret), false);
  assert.equal(verifyWahaWebhook(body, sign(body), ""), false);
});
