export interface User {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: string;
  status?: string;
  tenantName: string;
  tenantSlug: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  plan: string;
  status: string;
  settings: Record<string, any>;
}

export interface Contact {
  id: string;
  wahaChatId: string;
  phone: string;
  name: string | null;
  pushName: string | null;
  email: string | null;
  tags: string[];
  customFields: Record<string, any>;
  optOut: boolean;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface ConversationListItem {
  id: string;
  status: string;
  aiEnabled: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  assignedUserId: string | null;
  tags: string[];
  createdAt: string;
  contactId: string;
  contactName: string | null;
  contactPushName: string | null;
  contactPhone: string;
  sessionId: string;
  sessionLabel: string;
  assignedName: string | null;
}

export interface ConversationDetail {
  conversation: {
    id: string;
    status: string;
    aiEnabled: boolean;
    unreadCount: number;
    assignedUserId: string | null;
    botPausedUntil: string | null;
    tags: string[];
    metadata: Record<string, any>;
    createdAt: string;
  };
  contact: Contact;
  session: WhatsappSession;
  assignedName: string | null;
  escalation?: {
    id: string;
    channel: string;
    status: string;
    assignedUserId: string | null;
    assignedName: string | null;
    question: string;
    error: string | null;
    notifiedAt: string | null;
    remindedAt: string | null;
    escalatedAt: string | null;
    answeredAt: string | null;
    metadata: Record<string, any>;
    createdAt: string;
  } | null;
}

export interface Message {
  id: string;
  conversationId?: string;
  direction: "inbound" | "outbound";
  author: "contact" | "agent" | "bot" | "system";
  authorUserId: string | null;
  agentId: string | null;
  body: string;
  type: string;
  mediaUrl: string | null;
  mediaMime: string | null;
  mediaFilename: string | null;
  status: string;
  aiMetadata: Record<string, any> | null;
  createdAt: string;
  sentAt: string | null;
  replyToMessageId: string | null;
}

export interface ConversationNote {
  id: string;
  conversationId: string;
  authorUserId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuickReply {
  id: string;
  shortcut: string;
  title: string;
  body: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Item da fila de aprovação: rascunho da IA ou mensagem que falhou ao enviar.
 */
export interface BusinessHoursDay {
  enabled: boolean;
  start: string;
  end: string;
}

export type BusinessHours = Record<string, BusinessHoursDay>;

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerType: "keyword" | "tag";
  keywords: string;
  tag: string | null;
  replyBody: string | null;
  assignUserId: string | null;
  addTags: string[];
  pauseAi: boolean;
  priority: number;
  cooldownMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export interface QueueItem {
  id: string;
  conversationId: string;
  body: string;
  status: "draft" | "failed";
  aiMetadata: Record<string, any> | null;
  createdAt: string;
  conversationStatus: string;
  contactName: string | null;
  contactPushName: string | null;
  contactPhone: string;
  sessionLabel: string;
}

/**
 * Item da lista de escalações: pedido de apoio da equipa com contexto da
 * conversa, para gerir sem abrir cada conversa.
 */
export interface EscalationListItem {
  id: string;
  conversationId: string;
  messageId: string | null;
  channel: string;
  status: string;
  reason: string | null;
  question: string;
  context: string;
  answer: string | null;
  error: string | null;
  notifiedAt: string | null;
  remindedAt: string | null;
  escalatedAt: string | null;
  answeredAt: string | null;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, any>;
  assignedUserId: string | null;
  assignedName: string | null;
  conversationStatus: string;
  aiEnabled: boolean;
  contactId: string;
  contactName: string | null;
  contactPushName: string | null;
  contactPhone: string;
}

export interface EscalationsResponse {
  items: EscalationListItem[];
  total: number;
  counts: {
    open: number;
    answered: number;
    unanswered: number;
    failed: number;
    cancelled: number;
    total: number;
  };
}

export interface EscalationSummary {
  open: number;
  pending: number;
  notified: number;
  unanswered: number;
  answered: number;
  failed: number;
  cancelled: number;
  total: number;
}

export interface EscalationMetrics {
  period: { from: string; to: string };
  slaEnabled: boolean;
  slaMinutes: number;
  totals: {
    total: number;
    open: number;
    answered: number;
    unanswered: number;
    failed: number;
    cancelled: number;
  };
  response: {
    answered: number;
    avgMinutes: number | null;
    medianMinutes: number | null;
    withinSla: number;
    withinSlaPct: number | null;
  };
  byResponsible: Array<{
    userId: string | null;
    name: string | null;
    total: number;
    answered: number;
    unanswered: number;
    avgMinutes: number | null;
  }>;
  byChannel: Array<{
    channel: string;
    total: number;
    answered: number;
    unanswered: number;
    avgMinutes: number | null;
  }>;
}

export interface Agent {
  id: string;
  name: string;
  description: string | null;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  persona: Record<string, string>;
  mode: string;
  status: string;
  handoffRules: string;
  guardrails: string;
  isDefault: boolean;
  version: number;
  knowledgeBaseIds: string[];
  playbookIds: string[];
  createdAt: string;
}

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

export interface KnowledgeDocument {
  id: string;
  knowledgeBaseId: string;
  title: string;
  content: string;
  sourceType: string;
  status: string;
  error: string | null;
  metadata: Record<string, any>;
  createdAt: string;
}

export interface Faq {
  id: string;
  question: string;
  answer: string;
  knowledgeBaseId: string | null;
  agentId: string | null;
  isActive: boolean;
  status: "pending" | "active" | "rejected";
  source: string;
  conversationId: string | null;
  createdAt: string;
}

export interface PlaybookStep {
  id: string;
  type: string;
  prompt: string;
  field?: string;
  options?: string[];
}

export interface Playbook {
  id: string;
  name: string;
  description: string | null;
  status: string;
  triggerType: string;
  triggerValue: string;
  definition: { steps?: PlaybookStep[] };
  createdAt: string;
}

export interface WhatsappSession {
  id: string;
  wahaSessionName: string;
  label: string;
  phoneNumber: string | null;
  pushName: string | null;
  engine: string;
  status: string;
  isDefault: boolean;
  lastStatusAt: string | null;
  createdAt: string;
}

export interface LearningExample {
  id: string;
  agentId: string | null;
  agentName: string | null;
  input: string;
  idealOutput: string;
  source: string;
  isActive: boolean;
  hasEmbedding: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LearningStats {
  total: number;
  active: number;
  inactive: number;
  indexed: number;
  pending: number;
  feedback: number;
  escalation: number;
  history: number;
  manual: number;
}

export interface FeedbackItem {
  id: string;
  rating: "good" | "bad";
  correctedResponse: string | null;
  notes: string | null;
  appliedToLearning: boolean;
  createdAt: string;
  messageId: string;
  agentId: string | null;
  conversationId: string;
  originalResponse: string;
  conversationPreview: string | null;
}

export interface AnalyticsOverview {
  conversations: { total: number; open: number; pending: number; closed: number };
  messages: { inbound: number; outbound: number; bot: number; agent: number };
  feedback: { good: number; bad: number; total: number; score: number };
  handoffRate: number;
  avgResponseSeconds: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TenantUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}
