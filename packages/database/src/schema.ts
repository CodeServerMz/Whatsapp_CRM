import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(768)";
  },
  toDriver(value: number[]) {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string) {
    return JSON.parse(value) as number[];
  },
});

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  status: text("status").notNull().default("active"),
  plan: text("plan").notNull().default("free"),
  settings: jsonb("settings")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  ...timestamps,
}, (t) => [uniqueIndex("tenants_slug_uq").on(t.slug)]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email").notNull(),
  // Telefone/WhatsApp (formato internacional, ex.: 25884xxxxxxx) usado para
  // receber escalações quando a IA não souber responder.
  phone: text("phone"),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("agent"),
  status: text("status").notNull().default("active"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex("users_email_uq").on(t.email),
  index("users_tenant_idx").on(t.tenantId),
]);

export const refreshTokens = pgTable("refresh_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("refresh_tokens_user_idx").on(t.userId),
  index("refresh_tokens_expires_idx").on(t.expiresAt),
]);

export const whatsappSessions = pgTable("whatsapp_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  wahaSessionName: text("waha_session_name").notNull(),
  label: text("label").notNull(),
  phoneNumber: text("phone_number"),
  pushName: text("push_name"),
  engine: text("engine").notNull().default("NOWEB"),
  status: text("status").notNull().default("STOPPED"),
  isDefault: boolean("is_default").notNull().default(false),
  metadata: jsonb("metadata")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  lastStatusAt: timestamp("last_status_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex("whatsapp_sessions_name_uq").on(t.wahaSessionName),
  index("whatsapp_sessions_tenant_idx").on(t.tenantId),
]);

export const contacts = pgTable("contacts", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  wahaChatId: text("waha_chat_id").notNull(),
  phone: text("phone").notNull(),
  name: text("name"),
  pushName: text("push_name"),
  email: text("email"),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  customFields: jsonb("custom_fields")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  optOut: boolean("opt_out").notNull().default(false),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex("contacts_tenant_chat_uq").on(t.tenantId, t.wahaChatId),
  index("contacts_tenant_phone_idx").on(t.tenantId, t.phone),
]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id")
    .notNull()
    .references(() => contacts.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => whatsappSessions.id, { onDelete: "cascade" }),
  assignedUserId: uuid("assigned_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  status: text("status").notNull().default("open"),
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  botPausedUntil: timestamp("bot_paused_until", { withTimezone: true }),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  lastMessagePreview: text("last_message_preview"),
  unreadCount: integer("unread_count").notNull().default(0),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  // Estado das automações por conversa: mapa ruleId -> ISO da última execução
  // (usado para respeitar o cooldown de cada regra).
  automationState: jsonb("automation_state")
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  // Follow-up automático: quantos foram enviados desde a última mensagem do
  // cliente e quando foi o último (repostos quando o cliente responde).
  followUpCount: integer("follow_up_count").notNull().default(0),
  followUpSentAt: timestamp("follow_up_sent_at", { withTimezone: true }),
  metadata: jsonb("metadata")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  ...timestamps,
}, (t) => [
  uniqueIndex("conversations_tenant_contact_session_uq").on(
    t.tenantId,
    t.contactId,
    t.sessionId,
  ),
  index("conversations_tenant_idx").on(t.tenantId),
  index("conversations_tenant_last_message_idx").on(
    t.tenantId,
    t.lastMessageAt,
  ),
  index("conversations_contact_idx").on(t.contactId),
  index("conversations_last_message_idx").on(t.lastMessageAt),
]);

export const messages = pgTable("messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  wahaMessageId: text("waha_message_id"),
  direction: text("direction").notNull(),
  author: text("author").notNull(),
  authorUserId: uuid("author_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  agentId: uuid("agent_id"),
  body: text("body").notNull().default(""),
  type: text("type").notNull().default("text"),
  mediaUrl: text("media_url"),
  mediaMime: text("media_mime"),
  mediaFilename: text("media_filename"),
  status: text("status").notNull().default("sent"),
  replyToMessageId: uuid("reply_to_message_id"),
  rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>(),
  aiMetadata: jsonb("ai_metadata").$type<Record<string, unknown>>(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  // Concluída com sucesso (inbound tratado / histórico importado).
  processedAt: timestamp("processed_at", { withTimezone: true }),
  // Lease de processamento: evita que dois workers tratem a mesma mensagem e
  // permite recuperar mensagens cujo worker morreu a meio (após expirar).
  processingAt: timestamp("processing_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [
  // O mesmo id de mensagem da WAHA pode existir em tenants diferentes; a
  // unicidade tem de ser por tenant e não global.
  uniqueIndex("messages_tenant_waha_id_uq").on(t.tenantId, t.wahaMessageId),
  index("messages_conversation_idx").on(t.conversationId, t.createdAt),
  index("messages_processing_idx").on(t.direction, t.processingAt),
  index("messages_tenant_idx").on(t.tenantId),
]);

// Notas internas: visíveis apenas para a equipa, nunca enviadas ao cliente.
export const conversationNotes = pgTable("conversation_notes", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  authorUserId: uuid("author_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  body: text("body").notNull(),
  ...timestamps,
}, (t) => [
  index("conversation_notes_conversation_idx").on(
    t.conversationId,
    t.createdAt,
  ),
]);

// Respostas rápidas reutilizáveis pela equipa (atalho + texto).
export const quickReplies = pgTable("quick_replies", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  shortcut: text("shortcut").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  ...timestamps,
}, (t) => [
  uniqueIndex("quick_replies_tenant_shortcut_uq").on(t.tenantId, t.shortcut),
  index("quick_replies_tenant_idx").on(t.tenantId),
]);

// Regras de automação: quando uma mensagem inbound cumpre o gatilho
// (palavra-chave ou etiqueta da conversa), aplicam ações como responder,
// atribuir um responsável, adicionar etiquetas ou pausar a IA.
export const automationRules = pgTable("automation_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  // keyword | tag
  triggerType: text("trigger_type").notNull().default("keyword"),
  // Lista separada por vírgulas (gatilho keyword).
  keywords: text("keywords").notNull().default(""),
  // Etiqueta da conversa (gatilho tag).
  tag: text("tag"),
  // Ações (todas opcionais, mas pelo menos uma tem de estar preenchida).
  replyBody: text("reply_body"),
  assignUserId: uuid("assign_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  addTags: jsonb("add_tags").$type<string[]>().notNull().default([]),
  // Não deixa a IA responder a esta mensagem (a equipa assume).
  pauseAi: boolean("pause_ai").notNull().default(false),
  // Regras com prioridade maior são avaliadas primeiro.
  priority: integer("priority").notNull().default(0),
  // Tempo mínimo entre execuções da regra na mesma conversa.
  cooldownMinutes: integer("cooldown_minutes").notNull().default(0),
  ...timestamps,
}, (t) => [
  index("automation_rules_tenant_idx").on(t.tenantId, t.priority),
]);

export const agents = pgTable("agents", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  model: text("model").notNull().default("qwen2.5:1.5b-instruct"),
  temperature: doublePrecision("temperature").notNull().default(0.3),
  maxTokens: integer("max_tokens").notNull().default(600),
  systemPrompt: text("system_prompt").notNull().default(""),
  persona: jsonb("persona")
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  mode: text("mode").notNull().default("approve"),
  status: text("status").notNull().default("active"),
  handoffRules: text("handoff_rules").notNull().default(""),
  guardrails: text("guardrails").notNull().default(""),
  isDefault: boolean("is_default").notNull().default(false),
  version: integer("version").notNull().default(1),
  ...timestamps,
}, (t) => [index("agents_tenant_idx").on(t.tenantId)]);

export const agentVersions = pgTable("agent_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("agent_versions_agent_idx").on(t.agentId, t.version)]);

export const knowledgeBases = pgTable("knowledge_bases", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  ...timestamps,
}, (t) => [index("knowledge_bases_tenant_idx").on(t.tenantId)]);

export const knowledgeDocuments = pgTable("knowledge_documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  knowledgeBaseId: uuid("knowledge_base_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  content: text("content").notNull(),
  sourceType: text("source_type").notNull().default("text"),
  sourceUrl: text("source_url"),
  status: text("status").notNull().default("processing"),
  error: text("error"),
  metadata: jsonb("metadata")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  ...timestamps,
}, (t) => [index("knowledge_documents_base_idx").on(t.knowledgeBaseId)]);

export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  documentId: uuid("document_id")
    .notNull()
    .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
  tokenCount: integer("token_count").notNull().default(0),
  embedding: vector("embedding"),
  metadata: jsonb("metadata")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("knowledge_chunks_document_idx").on(t.documentId),
  index("knowledge_chunks_tenant_idx").on(t.tenantId),
  index("knowledge_chunks_embedding_idx").using(
    "hnsw",
    t.embedding.op("vector_cosine_ops"),
  ),
]);

export const faqs = pgTable("faqs", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  knowledgeBaseId: uuid("knowledge_base_id").references(() => knowledgeBases.id, {
    onDelete: "cascade",
  }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  embedding: vector("embedding"),
  isActive: boolean("is_active").notNull().default(true),
  // "pending" e "rejected" existem para FAQs extraídas do histórico, que só
  // entram no RAG depois de aprovadas por um humano.
  status: text("status").notNull().default("active"),
  source: text("source").notNull().default("manual"),
  conversationId: uuid("conversation_id").references(() => conversations.id, {
    onDelete: "set null",
  }),
  sourceMessageId: uuid("source_message_id").references(() => messages.id, {
    onDelete: "set null",
  }),
  ...timestamps,
}, (t) => [
  index("faqs_tenant_idx").on(t.tenantId),
  index("faqs_tenant_status_idx").on(t.tenantId, t.status),
  // Pesquisa semântica (ORDER BY embedding <=> ...) sem scan completo.
  index("faqs_embedding_idx").using(
    "hnsw",
    t.embedding.op("vector_cosine_ops"),
  ),
]);

export const learningExamples = pgTable("learning_examples", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "cascade" }),
  input: text("input").notNull(),
  idealOutput: text("ideal_output").notNull(),
  source: text("source").notNull().default("manual"),
  embedding: vector("embedding"),
  isActive: boolean("is_active").notNull().default(true),
  ...timestamps,
}, (t) => [
  index("learning_examples_agent_idx").on(t.agentId),
  // Pesquisa semântica de exemplos (ORDER BY embedding <=> ...).
  index("learning_examples_embedding_idx").using(
    "hnsw",
    t.embedding.op("vector_cosine_ops"),
  ),
]);

export const playbooks = pgTable("playbooks", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("draft"),
  triggerType: text("trigger_type").notNull().default("keyword"),
  triggerValue: text("trigger_value").notNull().default(""),
  definition: jsonb("definition")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({ steps: [] }),
  ...timestamps,
}, (t) => [index("playbooks_tenant_idx").on(t.tenantId)]);

export const playbookRuns = pgTable("playbook_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  playbookId: uuid("playbook_id")
    .notNull()
    .references(() => playbooks.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("running"),
  currentStep: integer("current_step").notNull().default(0),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  ...timestamps,
}, (t) => [index("playbook_runs_conversation_idx").on(t.conversationId)]);

export const agentKnowledgeBases = pgTable("agent_knowledge_bases", {
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  knowledgeBaseId: uuid("knowledge_base_id")
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: "cascade" }),
}, (t) => [index("agent_kb_agent_idx").on(t.agentId)]);

export const agentPlaybooks = pgTable("agent_playbooks", {
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  playbookId: uuid("playbook_id")
    .notNull()
    .references(() => playbooks.id, { onDelete: "cascade" }),
}, (t) => [index("agent_playbook_agent_idx").on(t.agentId)]);

export const feedback = pgTable("feedback", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  messageId: uuid("message_id")
    .notNull()
    .references(() => messages.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
  rating: text("rating").notNull(),
  correctedResponse: text("corrected_response"),
  notes: text("notes"),
  reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  appliedToLearning: boolean("applied_to_learning").notNull().default(false),
  ...timestamps,
}, (t) => [
  index("feedback_tenant_idx").on(t.tenantId),
  index("feedback_message_idx").on(t.messageId),
]);

export const webhookEvents = pgTable("webhook_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: text("event_id").notNull(),
  tenantId: uuid("tenant_id").references(() => tenants.id, {
    onDelete: "cascade",
  }),
  wahaSessionName: text("waha_session_name"),
  eventType: text("event_type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex("webhook_events_event_id_uq").on(t.eventId),
  // Apoia a limpeza periódica por idade (retenção).
  index("webhook_events_created_idx").on(t.createdAt),
]);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("audit_logs_tenant_idx").on(t.tenantId),
  // Apoia a limpeza periódica por idade (retenção).
  index("audit_logs_created_idx").on(t.createdAt),
]);

// Pedidos de escalação quando a IA não sabe responder: notifica alguém da
// equipa (WhatsApp prioritário, depois email) e regista o desfecho.
export const escalationRequests = pgTable("escalation_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  // Mensagem inbound que originou a dúvida (quando aplicável).
  messageId: uuid("message_id").references(() => messages.id, {
    onDelete: "set null",
  }),
  assignedUserId: uuid("assigned_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  channel: text("channel").notNull().default("whatsapp"), // whatsapp|email
  // pending|notified|unanswered|answered|failed|skipped|cancelled
  status: text("status").notNull().default("pending"),
  reason: text("reason"),
  question: text("question").notNull().default(""),
  context: text("context").notNull().default(""),
  // Resposta dada pela equipa (preenchida quando respondem no CRM).
  answer: text("answer"),
  notifiedAt: timestamp("notified_at", { withTimezone: true }),
  // SLA: quando o lembrete ao responsável foi enviado e quando o pedido foi
  // escalado para um segundo responsável (ou registado como sem resposta).
  remindedAt: timestamp("reminded_at", { withTimezone: true }),
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
  error: text("error"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  ...timestamps,
}, (t) => [
  index("escalation_requests_tenant_idx").on(t.tenantId),
  index("escalation_requests_conversation_idx").on(t.conversationId),
  index("escalation_requests_status_idx").on(t.status, t.createdAt),
]);

