export interface AuthUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: string;
  tenantName: string;
  tenantSlug: string;
}

export interface JwtPayload {
  sub: string;
  tenantId: string;
  role: string;
  type: "access" | "refresh";
}

export interface AiReply {
  reply: string;
  confidence: number;
  handoff: boolean;
  intent: string;
  usedSources: string[];
}

export interface RagSource {
  id: string;
  title: string;
  content: string;
  score: number;
  kind: "document" | "faq" | "example";
}

export interface WahaWebhookEvent {
  id?: string;
  timestamp?: number;
  event: string;
  session: string;
  metadata?: Record<string, string>;
  me?: { id: string; pushName?: string } | null;
  payload: Record<string, any>;
  engine?: string;
  environment?: Record<string, any>;
}

export interface WahaMessagePayload {
  id: string;
  timestamp: number;
  from: string;
  fromMe: boolean;
  to?: string;
  body?: string;
  hasMedia?: boolean;
  media?: {
    url?: string | null;
    mimetype?: string | null;
    filename?: string | null;
    error?: string | null;
  } | null;
  participant?: string | null;
  ack?: number;
  ackName?: string;
  replyTo?: {
    id?: string;
    participant?: string;
    body?: string;
    hasMedia?: boolean;
  } | null;
  _data?: Record<string, any>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AnalyticsOverview {
  conversations: {
    total: number;
    open: number;
    pending: number;
    closed: number;
  };
  messages: {
    inbound: number;
    outbound: number;
    bot: number;
    agent: number;
  };
  feedback: {
    good: number;
    bad: number;
    score: number;
  };
  handoffRate: number;
  avgResponseSeconds: number;
}
