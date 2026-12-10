import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createUserSchema,
  escalateConversationSchema,
  messageUpdateSchema,
  updateUserSchema,
  wahaSessionCreateSchema,
} from "./schemas.js";

test("createUserSchema aplica o role por omissão", () => {
  const parsed = createUserSchema.parse({
    name: "Ana",
    email: "ana@example.com",
    password: "segredo123",
  });
  assert.equal(parsed.role, "agent");
});

test("updateUserSchema aceita apenas roles e estados conhecidos", () => {
  assert.deepEqual(updateUserSchema.parse({ role: "owner" }), { role: "owner" });
  assert.throws(() => updateUserSchema.parse({ role: "superadmin" }));
  assert.throws(() => updateUserSchema.parse({ status: "deleted" }));
});

test("updateUserSchema rejeita passwords demasiado curtas", () => {
  assert.throws(() => updateUserSchema.parse({ password: "123" }));
});

test("messageUpdateSchema limita o tamanho do corpo", () => {
  assert.equal(messageUpdateSchema.parse({ body: "olá" }).body, "olá");
  assert.throws(() => messageUpdateSchema.parse({ body: "x".repeat(4097) }));
});

test("escalateConversationSchema aceita pergunta opcional e limita o tamanho", () => {
  assert.deepEqual(escalateConversationSchema.parse({}), {});
  assert.equal(
    escalateConversationSchema.parse({ question: "  Ajuda?  " }).question,
    "Ajuda?",
  );
  assert.throws(() =>
    escalateConversationSchema.parse({ question: "x".repeat(2001) }),
  );
});

test("wahaSessionCreateSchema ativa a importação de histórico por omissão", () => {
  const parsed = wahaSessionCreateSchema.parse({ label: "Principal" });
  assert.equal(parsed.syncHistory, true);
  assert.equal(parsed.fullSync, false);
  assert.equal(parsed.isDefault, false);
});

test("wahaSessionCreateSchema respeita fullSync explícito", () => {
  const parsed = wahaSessionCreateSchema.parse({
    label: "Principal",
    syncHistory: true,
    fullSync: true,
  });
  assert.equal(parsed.fullSync, true);
});
