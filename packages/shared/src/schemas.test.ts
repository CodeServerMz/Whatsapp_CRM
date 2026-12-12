import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ESCALATION_STATUSES,
  OPEN_ESCALATION_STATUSES,
} from "./constants.js";
import {
  automationRuleCreateSchema,
  businessHoursSchema,
  createUserSchema,
  escalateConversationSchema,
  messageUpdateSchema,
  tenantSettingsSchema,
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

test("tenantSettingsSchema valida o SLA de escalação", () => {
  const parsed = tenantSettingsSchema.parse({
    escalationSlaEnabled: true,
    escalationSlaMinutes: 15,
    escalationSecondAfterMinutes: 45,
  });
  assert.deepEqual(parsed, {
    escalationSlaEnabled: true,
    escalationSlaMinutes: 15,
    escalationSecondAfterMinutes: 45,
  });
  assert.throws(() =>
    tenantSettingsSchema.parse({ escalationSlaMinutes: 0 }),
  );
  assert.throws(() =>
    tenantSettingsSchema.parse({ escalationSecondAfterMinutes: 2881 }),
  );
});

test("os estados de escalação incluem 'sem resposta' e os abertos são um subconjunto", () => {
  assert.ok(ESCALATION_STATUSES.includes("unanswered"));
  assert.deepEqual([...OPEN_ESCALATION_STATUSES], [
    "pending",
    "notified",
    "unanswered",
  ]);
  for (const status of OPEN_ESCALATION_STATUSES) {
    assert.ok(ESCALATION_STATUSES.includes(status));
  }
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

test("businessHoursSchema aceita dias válidos e rejeita horas inválidas", () => {
  const parsed = businessHoursSchema.parse({
    "1": { enabled: true, start: "08:00", end: "17:30" },
    "0": { enabled: false, start: "09:00", end: "13:00" },
  });
  assert.equal(parsed["1"]?.end, "17:30");
  assert.throws(() =>
    businessHoursSchema.parse({
      "1": { enabled: true, start: "8:00", end: "17:00" },
    }),
  );
  assert.throws(() =>
    businessHoursSchema.parse({
      "7": { enabled: true, start: "08:00", end: "17:00" },
    }),
  );
});

test("automationRuleCreateSchema exige o gatilho correto", () => {
  const keyword = automationRuleCreateSchema.parse({
    name: "Pedido de preço",
    triggerType: "keyword",
    keywords: "preço, tabela",
  });
  assert.equal(keyword.triggerType, "keyword");

  assert.throws(() =>
    automationRuleCreateSchema.parse({
      name: "Sem palavra-chave",
      triggerType: "keyword",
      keywords: "   ",
    }),
  );
  assert.throws(() =>
    automationRuleCreateSchema.parse({
      name: "Sem etiqueta",
      triggerType: "tag",
    }),
  );
  assert.equal(
    automationRuleCreateSchema.parse({
      name: "VIP",
      triggerType: "tag",
      tag: "vip",
      pauseAi: true,
    }).tag,
    "vip",
  );
});
