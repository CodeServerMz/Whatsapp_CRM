export interface User {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: string;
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
    metadata: Record<string, any>;
    createdAt: string;
  };
  contact: Contact;
  session: WhatsappSession;
  assignedName: string | null;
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
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}
