import { z } from "zod";
import {
  AGENT_MODES,
  AGENT_STATUSES,
  CONVERSATION_STATUSES,
  DOCUMENT_SOURCE_TYPES,
  FEEDBACK_RATINGS,
  PLAYBOOK_STATUSES,
  USER_ROLES,
  USER_STATUSES,
} from "./constants.js";

const id = z.string().uuid();

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export const registerTenantSchema = z.object({
  companyName: z.string().min(2).max(120),
  slug: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, "Use apenas letras minúsculas, números e hífen"),
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(6).max(128),
});

const phoneSchema = z
  .string()
  .trim()
  .max(30)
  .regex(/^[+\d\s()-]*$/, "Número inválido")
  .optional()
  .nullable();

export const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(6).max(128),
  role: z.enum(USER_ROLES).default("agent"),
  phone: phoneSchema,
});

export const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  password: z.string().min(6).max(128).optional(),
  phone: phoneSchema,
});

export const contactCreateSchema = z.object({
  phone: z.string().min(5).max(30),
  name: z.string().max(120).optional().nullable(),
  email: z.string().email().optional().nullable(),
  tags: z.array(z.string()).default([]),
  customFields: z.record(z.string(), z.unknown()).default({}),
  optOut: z.boolean().default(false),
});

export const contactUpdateSchema = contactCreateSchema.partial();

export const conversationUpdateSchema = z.object({
  status: z.enum(CONVERSATION_STATUSES).optional(),
  assignedUserId: id.nullable().optional(),
  aiEnabled: z.boolean().optional(),
  botPausedUntil: z.coerce.date().nullable().optional(),
});

export const sendMessageSchema = z.object({
  body: z.string().min(1).max(4096),
  replyToId: id.optional().nullable(),
});

export const escalateConversationSchema = z.object({
  question: z.string().trim().max(2000).optional().nullable(),
});

export const conversationTagsSchema = z.object({
  tags: z
    .array(z.string().trim().min(1).max(32))
    .max(12, "Máximo de 12 etiquetas por conversa"),
});

export const conversationNoteCreateSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

const quickReplyShortcut = z
  .string()
  .trim()
  .min(2)
  .max(24)
  .regex(/^[a-zA-Z0-9_-]+$/, "Use apenas letras, números, hífen ou underscore")
  .transform((value) => value.toLowerCase());

export const quickReplyCreateSchema = z.object({
  shortcut: quickReplyShortcut.optional(),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(2000),
});

export const quickReplyUpdateSchema = z
  .object({
    shortcut: quickReplyShortcut.optional(),
    title: z.string().trim().min(1).max(80).optional(),
    body: z.string().trim().min(1).max(2000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Nada para atualizar",
  });

const hourValue = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa o formato HH:MM");

export const businessHoursDaySchema = z.object({
  enabled: z.boolean(),
  start: hourValue,
  end: hourValue,
});

// Chaves "0" (domingo) a "6" (sábado).
export const businessHoursSchema = z.record(
  z.string().regex(/^[0-6]$/),
  businessHoursDaySchema,
);

export const AUTOMATION_TRIGGER_TYPES = ["keyword", "tag"] as const;
const automationTag = z.string().trim().min(1).max(32);

export const automationRuleCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    enabled: z.boolean().optional(),
    triggerType: z.enum(AUTOMATION_TRIGGER_TYPES),
    keywords: z.string().trim().max(1000).optional(),
    tag: automationTag.nullable().optional(),
    replyBody: z.string().trim().max(4000).nullable().optional(),
    assignUserId: id.nullable().optional(),
    addTags: z.array(automationTag).max(12).optional(),
    pauseAi: z.boolean().optional(),
    priority: z.number().int().min(0).max(1000).optional(),
    cooldownMinutes: z.number().int().min(0).max(10080).optional(),
  })
  .refine(
    (value) =>
      value.triggerType !== "tag" || (value.tag ?? "").trim().length > 0,
    { message: "Escolhe a etiqueta que ativa a regra", path: ["tag"] },
  )
  .refine(
    (value) => value.triggerType !== "keyword" || (value.keywords ?? "").trim().length > 0,
    { message: "Indica pelo menos uma palavra-chave", path: ["keywords"] },
  );

export const automationRuleUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    enabled: z.boolean().optional(),
    triggerType: z.enum(AUTOMATION_TRIGGER_TYPES).optional(),
    keywords: z.string().trim().max(1000).optional(),
    tag: automationTag.nullable().optional(),
    replyBody: z.string().trim().max(4000).nullable().optional(),
    assignUserId: id.nullable().optional(),
    addTags: z.array(automationTag).max(12).optional(),
    pauseAi: z.boolean().optional(),
    priority: z.number().int().min(0).max(1000).optional(),
    cooldownMinutes: z.number().int().min(0).max(10080).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Nada para atualizar",
  });

export const messageUpdateSchema = z.object({
  body: z.string().min(1).max(4096),
});

export const agentCreateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  model: z.string().min(1).default("qwen2.5:1.5b-instruct"),
  temperature: z.number().min(0).max(2).default(0.3),
  maxTokens: z.number().int().min(64).max(8192).default(600),
  systemPrompt: z.string().max(20000).default(""),
  persona: z
    .object({
      tone: z.string().default("simpático e profissional"),
      language: z.string().default("pt-MZ"),
      greeting: z.string().default("Olá! Como posso ajudar?"),
      signature: z.string().default(""),
      restrictions: z.string().default(""),
    })
    .prefault({}),
  mode: z.enum(AGENT_MODES).default("approve"),
  status: z.enum(AGENT_STATUSES).default("active"),
  handoffRules: z.string().max(5000).default(""),
  guardrails: z.string().max(5000).default(""),
  knowledgeBaseIds: z.array(id).default([]),
  playbookIds: z.array(id).default([]),
  isDefault: z.boolean().default(false),
});

export const agentUpdateSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).optional().nullable(),
  model: z.string().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(64).max(8192).optional(),
  systemPrompt: z.string().max(20000).optional(),
  persona: z
    .object({
      tone: z.string().optional(),
      language: z.string().optional(),
      greeting: z.string().optional(),
      signature: z.string().optional(),
      restrictions: z.string().optional(),
    })
    .optional(),
  mode: z.enum(AGENT_MODES).optional(),
  status: z.enum(AGENT_STATUSES).optional(),
  handoffRules: z.string().max(5000).optional(),
  guardrails: z.string().max(5000).optional(),
  knowledgeBaseIds: z.array(id).optional(),
  playbookIds: z.array(id).optional(),
  isDefault: z.boolean().optional(),
});

export const agentTestSchema = z.object({
  message: z.string().min(1).max(4000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .max(30)
    .default([]),
});

export const knowledgeBaseCreateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
});

export const knowledgeDocumentCreateSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  sourceType: z.enum(DOCUMENT_SOURCE_TYPES).default("text"),
  sourceUrl: z.string().url().optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const faqCreateSchema = z.object({
  question: z.string().min(2).max(1000),
  answer: z.string().min(1).max(8000),
  knowledgeBaseId: id.optional().nullable(),
  agentId: id.optional().nullable(),
});

export const FAQ_STATUSES = ["pending", "active", "rejected"] as const;

export const faqUpdateSchema = faqCreateSchema.partial().extend({
  status: z.enum(FAQ_STATUSES).optional(),
});

export const faqBulkStatusSchema = z.object({
  status: z.enum(FAQ_STATUSES),
  ids: z.array(id).min(1).max(500).optional(),
});

export const learnFromHistorySchema = z.object({
  agentId: id.optional().nullable(),
  knowledgeBaseId: id.optional().nullable(),
  maxPairs: z.number().int().min(1).max(1000).default(200),
});

export const feedbackCreateSchema = z.object({
  messageId: id,
  rating: z.enum(FEEDBACK_RATINGS),
  correctedResponse: z.string().max(8000).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

export const promoteFeedbackSchema = z.object({
  learningExample: z.boolean().default(true),
  faq: z.boolean().default(false),
  knowledgeBaseId: id.optional().nullable(),
});

export const learningExampleCreateSchema = z.object({
  agentId: id.optional().nullable(),
  input: z.string().trim().min(1).max(4000),
  idealOutput: z.string().trim().min(1).max(8000),
  isActive: z.boolean().default(true),
});

export const learningExampleUpdateSchema = z
  .object({
    agentId: id.optional().nullable(),
    input: z.string().trim().min(1).max(4000).optional(),
    idealOutput: z.string().trim().min(1).max(8000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Nada para atualizar",
  });

export const playbookCreateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  status: z.enum(PLAYBOOK_STATUSES).default("draft"),
  triggerType: z.enum(["keyword", "intent", "manual"]).default("keyword"),
  triggerValue: z.string().max(500).default(""),
  definition: z
    .object({
      steps: z
        .array(
          z.object({
            id: z.string(),
            type: z.enum(["message", "question", "collect", "handoff", "end"]),
            prompt: z.string().default(""),
            field: z.string().optional(),
            options: z.array(z.string()).default([]),
          }),
        )
        .default([]),
    })
    .default({ steps: [] }),
});

export const playbookUpdateSchema = playbookCreateSchema.partial();

export const wahaSessionCreateSchema = z.object({
  label: z.string().min(1).max(120),
  isDefault: z.boolean().default(false),
  // Ativa o store do NOWEB e importa o histórico ao ligar.
  syncHistory: z.boolean().default(true),
  // true ≈ 1 ano de histórico; false ≈ 3 meses.
  fullSync: z.boolean().default(false),
});

export const wahaPairingCodeSchema = z.object({
  phoneNumber: z
    .string()
    .trim()
    .min(8)
    .max(25)
    .regex(/^\+?[\d\s()-]+$/, "Indica um número de telefone válido"),
});

export const tenantSettingsSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  aiModel: z.string().optional(),
  aiEmbeddingModel: z.string().optional(),
  autoReply: z.boolean().optional(),
  defaultMode: z.enum(AGENT_MODES).optional(),
  timezone: z.string().optional(),
  // Escalação: quando a IA não souber responder, notifica um utilizador da equipa.
  escalationEnabled: z.boolean().optional(),
  escalationUserId: id.nullable().optional(),
  escalationWhatsapp: z.boolean().optional(),
  escalationEmail: z.boolean().optional(),
  escalationCooldownMinutes: z.number().int().min(1).max(1440).optional(),
  // SLA em cascata: lembrete ao responsável e, depois, aviso a um segundo
  // responsável (ou owner/admin ativo como fallback).
  escalationSlaEnabled: z.boolean().optional(),
  escalationSlaMinutes: z.number().int().min(1).max(1440).optional(),
  escalationSecondAfterMinutes: z.number().int().min(1).max(2880).optional(),
  escalationSecondUserId: id.nullable().optional(),
  // Horário de atendimento: resposta automática fora de horas.
  businessHoursEnabled: z.boolean().optional(),
  businessHours: businessHoursSchema.optional(),
  outsideHoursMessage: z.string().trim().max(2000).optional(),
  outsideHoursCooldownMinutes: z.number().int().min(0).max(1440).optional(),
  // Follow-up automático de conversas sem resposta do cliente.
  followUpEnabled: z.boolean().optional(),
  followUpAfterMinutes: z.number().int().min(5).max(20160).optional(),
  followUpMessage: z.string().trim().max(2000).optional(),
  followUpMax: z.number().int().min(1).max(5).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterTenantInput = z.infer<typeof registerTenantSchema>;
export type AgentCreateInput = z.infer<typeof agentCreateSchema>;
