export const USER_ROLES = ["owner", "admin", "agent"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["active", "inactive"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const CONVERSATION_STATUSES = ["open", "pending", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MESSAGE_DIRECTIONS = ["inbound", "outbound"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_AUTHORS = ["contact", "agent", "bot", "system"] as const;
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number];

export const MESSAGE_TYPES = [
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "unknown",
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_STATUSES = [
  "draft",
  "pending",
  "queued",
  "sent",
  "delivered",
  "read",
  "failed",
  // Rascunho descartado/rejeitado por um humano. Fica registado no histórico
  // mas deixa de aparecer na fila de aprovação.
  "cancelled",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const AGENT_MODES = ["auto", "approve", "suggest"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const AGENT_STATUSES = ["active", "paused", "archived"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const DOCUMENT_STATUSES = ["processing", "ready", "failed"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_SOURCE_TYPES = ["text", "url", "faq", "file"] as const;
export type DocumentSourceType = (typeof DOCUMENT_SOURCE_TYPES)[number];

export const FEEDBACK_RATINGS = ["good", "bad"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export const PLAYBOOK_STATUSES = ["active", "paused", "draft"] as const;
export type PlaybookStatus = (typeof PLAYBOOK_STATUSES)[number];

export const ESCALATION_STATUSES = [
  "pending",
  "notified",
  // O SLA terminou sem ninguém responder; o pedido continua aberto até uma
  // resposta humana ou cancelamento.
  "unanswered",
  "answered",
  "failed",
  "skipped",
  "cancelled",
] as const;
export type EscalationStatus = (typeof ESCALATION_STATUSES)[number];

/** Pedidos ainda por resolver (inclui os que expiraram o SLA). */
export const OPEN_ESCALATION_STATUSES = [
  "pending",
  "notified",
  "unanswered",
] as const;
export type OpenEscalationStatus = (typeof OPEN_ESCALATION_STATUSES)[number];

export const SESSION_STATUSES = [
  "STOPPED",
  "STARTING",
  "SCAN_QR_CODE",
  "PASSKEY_REQUIRED",
  "PASSKEY_CONFIRMATION_REQUIRED",
  "WORKING",
  "FAILED",
  "UNKNOWN",
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const DEFAULT_AGENT_PROMPT = `És um assistente de atendimento ao cliente da {{empresa}}.
Responde em português de Moçambique, de forma clara, simpática e objetiva.
Usa apenas a informação da base de conhecimento fornecida.
Se não souberes a resposta, diz que vais encaminhar para um colega humano e define handoff=true.
Nunca inventes preços, prazos ou políticas; quando existirem nas fontes, usa-os.`;

export const HANDOFF_KEYWORDS = [
  "falar com humano",
  "falar com uma pessoa",
  "atendente",
  "humano",
  "reclamação",
  "reclamacao",
  "gerente",
  "advogado",
  "human",
  "manager",
  "supervisor",
  "complaint",
  "lawyer",
];
