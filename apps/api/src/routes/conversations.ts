import type { FastifyInstance } from "fastify";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import {
  agentKnowledgeBases,
  agents,
  contacts,
  conversationNotes,
  conversations,
  db,
  escalationRequests,
  learningExamples,
  messages,
  tenants,
  users,
  whatsappSessions,
} from "@codezap/database";
import {
  conversationNoteCreateSchema,
  conversationTagsSchema,
  conversationUpdateSchema,
  escalateConversationSchema,
  OPEN_ESCALATION_STATUSES,
  sendMessageSchema,
} from "@codezap/shared";
import {
  generateReply,
  retrieveKnowledge,
  retrieveLearningExamples,
} from "@codezap/ai";
import { AppError, notFound } from "../lib/errors.js";
import { enqueue, QUEUE_NAMES } from "../lib/queue.js";
import { publishEvent } from "../lib/realtime.js";
import { recordAudit } from "../lib/audit.js";

export default async function conversationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const query = request.query as {
      status?: string;
      q?: string;
      assignedUserId?: string;
      tag?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Number(query.limit ?? 50), 200);
    const offset = Number(query.offset ?? 0);

    const filters = [eq(conversations.tenantId, tenantId)];
    if (query.status) filters.push(eq(conversations.status, query.status));
    if (query.assignedUserId) {
      filters.push(eq(conversations.assignedUserId, query.assignedUserId));
    }
    if (query.tag?.trim()) {
      filters.push(
        sql`${conversations.tags} @> ${JSON.stringify([query.tag.trim()])}::jsonb`,
      );
    }
    if (query.q) {
      filters.push(
        or(
          ilike(contacts.name, `%${query.q}%`),
          ilike(contacts.phone, `%${query.q}%`),
          ilike(contacts.pushName, `%${query.q}%`),
          ilike(conversations.lastMessagePreview, `%${query.q}%`),
        )!,
      );
    }
    const where = and(...filters);

    const items = await db
      .select({
        id: conversations.id,
        status: conversations.status,
        aiEnabled: conversations.aiEnabled,
        unreadCount: conversations.unreadCount,
        lastMessageAt: conversations.lastMessageAt,
        lastMessagePreview: conversations.lastMessagePreview,
        assignedUserId: conversations.assignedUserId,
        tags: conversations.tags,
        createdAt: conversations.createdAt,
        contactId: contacts.id,
        contactName: contacts.name,
        contactPushName: contacts.pushName,
        contactPhone: contacts.phone,
        sessionId: whatsappSessions.id,
        sessionLabel: whatsappSessions.label,
        assignedName: users.name,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(
        whatsappSessions,
        eq(whatsappSessions.id, conversations.sessionId),
      )
      .leftJoin(
        users,
        and(
          eq(users.id, conversations.assignedUserId),
          eq(users.tenantId, tenantId),
        ),
      )
      .where(where)
      .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`))
      .limit(limit)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(where);

    return {
      items,
      total: count,
      page: Math.floor(offset / limit) + 1,
      pageSize: limit,
    };
  });

  app.get("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [conversation] = await db
      .select({
        conversation: conversations,
        contact: contacts,
        session: whatsappSessions,
        assignedName: users.name,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(
        whatsappSessions,
        eq(whatsappSessions.id, conversations.sessionId),
      )
      .leftJoin(
        users,
        and(
          eq(users.id, conversations.assignedUserId),
          eq(users.tenantId, tenantId),
        ),
      )
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);

    if (!conversation) throw notFound("Conversa");

    const [escalation] = await db
      .select({
        id: escalationRequests.id,
        channel: escalationRequests.channel,
        status: escalationRequests.status,
        assignedUserId: escalationRequests.assignedUserId,
        assignedName: users.name,
        question: escalationRequests.question,
        error: escalationRequests.error,
        notifiedAt: escalationRequests.notifiedAt,
        remindedAt: escalationRequests.remindedAt,
        escalatedAt: escalationRequests.escalatedAt,
        answeredAt: escalationRequests.answeredAt,
        metadata: escalationRequests.metadata,
        createdAt: escalationRequests.createdAt,
      })
      .from(escalationRequests)
      .leftJoin(users, eq(users.id, escalationRequests.assignedUserId))
      .where(
        and(
          eq(escalationRequests.tenantId, tenantId),
          eq(escalationRequests.conversationId, id),
        ),
      )
      .orderBy(desc(escalationRequests.createdAt))
      .limit(1);

    return { ...conversation, escalation: escalation ?? null };
  });

  app.get("/:id/messages", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const query = request.query as { limit?: string };

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!conversation) throw notFound("Conversa");

    const limit = Math.min(Number(query.limit ?? 100), 300);
    const rows = await db
      .select({
        id: messages.id,
        direction: messages.direction,
        author: messages.author,
        authorUserId: messages.authorUserId,
        agentId: messages.agentId,
        body: messages.body,
        type: messages.type,
        mediaUrl: messages.mediaUrl,
        mediaMime: messages.mediaMime,
        mediaFilename: messages.mediaFilename,
        status: messages.status,
        aiMetadata: messages.aiMetadata,
        createdAt: messages.createdAt,
        sentAt: messages.sentAt,
        replyToMessageId: messages.replyToMessageId,
      })
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(desc(messages.createdAt))
      .limit(limit);

    return rows.reverse();
  });

  app.patch("/:id", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = conversationUpdateSchema.parse(request.body);

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    if (input.assignedUserId) {
      const [assignee] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, input.assignedUserId),
            eq(users.tenantId, tenantId),
          ),
        )
        .limit(1);
      if (!assignee) {
        throw new AppError("Utilizador inválido para este tenant", 400);
      }
    }

    const [updated] = await db
      .update(conversations)
      .set({
        status: input.status ?? existing.status,
        assignedUserId:
          input.assignedUserId !== undefined
            ? input.assignedUserId
            : existing.assignedUserId,
        aiEnabled: input.aiEnabled ?? existing.aiEnabled,
        botPausedUntil:
          input.botPausedUntil !== undefined
            ? input.botPausedUntil
            : existing.botPausedUntil,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  app.post("/:id/takeover", async (request) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    const [updated] = await db
      .update(conversations)
      .set({
        assignedUserId: auth.sub,
        aiEnabled: false,
        status: "open",
        botPausedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(auth.tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  // Escalação manual: um humano pede apoio da equipa mesmo sem handoff
  // automático. Reutiliza o pedido aberto da conversa, se existir.
  app.post("/:id/escalate", async (request, reply) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };
    const input = escalateConversationSchema.parse(request.body ?? {});

    const [conversation] = await db
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)),
      )
      .limit(1);
    if (!conversation) throw notFound("Conversa");

    const [inbound] = await db
      .select({ id: messages.id, body: messages.body })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, id),
          eq(messages.tenantId, auth.tenantId),
          eq(messages.direction, "inbound"),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const question = (
      input.question?.trim() ||
      inbound?.body ||
      conversation.lastMessagePreview ||
      ""
    ).slice(0, 2000);

    const [existing] = await db
      .select()
      .from(escalationRequests)
      .where(
        and(
          eq(escalationRequests.tenantId, auth.tenantId),
          eq(escalationRequests.conversationId, id),
          inArray(escalationRequests.status, [...OPEN_ESCALATION_STATUSES]),
          gt(
            escalationRequests.createdAt,
            new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          ),
        ),
      )
      .orderBy(desc(escalationRequests.createdAt))
      .limit(1);

    let escalation = existing;
    if (existing) {
      const [updated] = await db
        .update(escalationRequests)
        .set({
          status: "pending",
          reason: "manual",
          question,
          messageId: inbound?.id ?? existing.messageId,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(escalationRequests.id, existing.id))
        .returning();
      escalation = updated;
    } else {
      const [created] = await db
        .insert(escalationRequests)
        .values({
          tenantId: auth.tenantId,
          conversationId: id,
          messageId: inbound?.id ?? null,
          channel: "whatsapp",
          status: "pending",
          reason: "manual",
          question,
          context: "",
        })
        .returning();
      escalation = created;
    }

    const [updatedConversation] = await db
      .update(conversations)
      .set({
        status: "pending",
        assignedUserId: conversation.assignedUserId ?? auth.sub,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await enqueue(
      QUEUE_NAMES.escalationNotify,
      {
        tenantId: auth.tenantId,
        conversationId: id,
        reason: "manual",
        question,
        messageId: inbound?.id,
        escalationId: escalation.id,
        force: true,
      },
      { jobId: `escalation-${escalation.id}-manual-${Date.now()}` },
    );

    await publishEvent(auth.tenantId, "handoff.required", {
      conversationId: id,
      reason: "manual",
    });
    await publishEvent(auth.tenantId, "conversation.updated", {
      conversation: updatedConversation,
    });
    await publishEvent(auth.tenantId, "escalation.updated", { escalation });

    await recordAudit(request, {
      tenantId: auth.tenantId,
      userId: auth.sub,
      action: "POST /conversations/:id/escalate",
      entity: "conversation",
      entityId: id,
      metadata: { escalationId: escalation.id },
    });

    return reply.code(202).send({ escalation });
  });

  app.post("/:id/resume-bot", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)))
      .limit(1);
    if (!existing) throw notFound("Conversa");

    const [updated] = await db
      .update(conversations)
      .set({
        aiEnabled: true,
        botPausedUntil: null,
        // Retomar a IA resolve o handoff: a conversa volta a estar aberta.
        status: existing.status === "pending" ? "open" : existing.status,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(tenantId, "conversation.updated", { conversation: updated });
    return updated;
  });

  app.post("/:id/read", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    await db
      .update(conversations)
      .set({ unreadCount: 0, updatedAt: new Date() })
      .where(and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)));
    return { ok: true };
  });

  // Etiquetas da conversa (diferentes das tags do contacto): ajudam a
  // organizar a fila e a filtrar por tema, campanha ou prioridade.
  app.put("/:id/tags", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };
    const input = conversationTagsSchema.parse(request.body);

    const [existing] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)),
      )
      .limit(1);
    if (!existing) throw notFound("Conversa");

    // Normaliza e remove duplicados (sem distinguir maiúsculas/minúsculas).
    const seen = new Set<string>();
    const tags: string[] = [];
    for (const raw of input.tags) {
      const tag = raw.trim().replace(/\s+/g, " ");
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
    }

    const [updated] = await db
      .update(conversations)
      .set({ tags, updatedAt: new Date() })
      .where(eq(conversations.id, id))
      .returning();

    await publishEvent(tenantId, "conversation.updated", {
      conversation: updated,
    });
    return updated;
  });

  // Notas internas: ficam ligadas à conversa mas nunca são enviadas ao
  // cliente nem entram no histórico do WhatsApp.
  app.get("/:id/notes", async (request) => {
    const tenantId = request.authUser!.tenantId;
    const { id } = request.params as { id: string };

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)),
      )
      .limit(1);
    if (!conversation) throw notFound("Conversa");

    return db
      .select({
        id: conversationNotes.id,
        conversationId: conversationNotes.conversationId,
        authorUserId: conversationNotes.authorUserId,
        authorName: users.name,
        body: conversationNotes.body,
        createdAt: conversationNotes.createdAt,
        updatedAt: conversationNotes.updatedAt,
      })
      .from(conversationNotes)
      .leftJoin(
        users,
        and(
          eq(users.id, conversationNotes.authorUserId),
          eq(users.tenantId, tenantId),
        ),
      )
      .where(
        and(
          eq(conversationNotes.tenantId, tenantId),
          eq(conversationNotes.conversationId, id),
        ),
      )
      .orderBy(asc(conversationNotes.createdAt));
  });

  app.post("/:id/notes", async (request, reply) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };
    const input = conversationNoteCreateSchema.parse(request.body);

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)),
      )
      .limit(1);
    if (!conversation) throw notFound("Conversa");

    const [author] = await db
      .select({ name: users.name })
      .from(users)
      .where(and(eq(users.id, auth.sub), eq(users.tenantId, auth.tenantId)))
      .limit(1);

    const [note] = await db
      .insert(conversationNotes)
      .values({
        tenantId: auth.tenantId,
        conversationId: id,
        authorUserId: auth.sub,
        body: input.body,
      })
      .returning();

    const payload = { ...note, authorName: author?.name ?? null };
    await publishEvent(auth.tenantId, "note.created", {
      note: payload,
      conversationId: id,
    });
    return reply.code(201).send(payload);
  });

  app.delete("/:id/notes/:noteId", async (request) => {
    const auth = request.authUser!;
    const { id, noteId } = request.params as { id: string; noteId: string };

    const [note] = await db
      .select()
      .from(conversationNotes)
      .where(
        and(
          eq(conversationNotes.id, noteId),
          eq(conversationNotes.conversationId, id),
          eq(conversationNotes.tenantId, auth.tenantId),
        ),
      )
      .limit(1);
    if (!note) throw notFound("Nota");

    const canDelete =
      note.authorUserId === auth.sub ||
      auth.role === "owner" ||
      auth.role === "admin";
    if (!canDelete) {
      throw new AppError("Sem permissão para eliminar esta nota", 403);
    }

    await db.delete(conversationNotes).where(eq(conversationNotes.id, noteId));
    await publishEvent(auth.tenantId, "note.deleted", {
      noteId,
      conversationId: id,
    });
    return { ok: true };
  });

  // Gera uma sugestão da IA a pedido de um humano (ex.: conversa em handoff
  // sem rascunho pendente). Fica como rascunho para aprovação, nunca é enviada
  // automaticamente.
  app.post(
    "/:id/suggest",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
      const tenantId = request.authUser!.tenantId;
      const { id } = request.params as { id: string };

      const [row] = await db
        .select({
          conversation: conversations,
          contact: contacts,
          tenant: tenants,
        })
        .from(conversations)
        .innerJoin(contacts, eq(contacts.id, conversations.contactId))
        .innerJoin(tenants, eq(tenants.id, conversations.tenantId))
        .where(
          and(eq(conversations.id, id), eq(conversations.tenantId, tenantId)),
        )
        .limit(1);
      if (!row) throw notFound("Conversa");
      if (row.contact.optOut) {
        throw new AppError("Contacto fez opt-out de mensagens", 409);
      }

      // Evita duplicar sugestões: se já existe um rascunho, devolve-o.
      const [existingDraft] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.tenantId, tenantId),
            eq(messages.conversationId, id),
            eq(messages.direction, "outbound"),
            eq(messages.status, "draft"),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      if (existingDraft) return existingDraft;

      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.tenantId, tenantId), eq(agents.status, "active")))
        .orderBy(desc(agents.isDefault), desc(agents.version))
        .limit(1);
      if (!agent) {
        throw new AppError(
          "Nenhum agente ativo. Ativa um agente para gerar sugestões.",
          409,
        );
      }

      const historyRows = await db
        .select({
          direction: messages.direction,
          body: messages.body,
          type: messages.type,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, id),
            ne(messages.status, "draft"),
            ne(messages.status, "failed"),
            ne(messages.status, "cancelled"),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(Number(process.env.AI_MAX_HISTORY ?? 12));

      const ordered = historyRows
        .reverse()
        .filter((item) => item.body?.trim() && item.type === "text");
      const lastInboundIndex = ordered
        .map((item) => item.direction)
        .lastIndexOf("inbound");
      if (lastInboundIndex < 0) {
        throw new AppError(
          "A conversa não tem mensagens do cliente para responder.",
          409,
        );
      }
      const input = ordered[lastInboundIndex]!.body;
      const history = ordered.slice(0, lastInboundIndex).map((item) => ({
        role:
          item.direction === "inbound"
            ? ("user" as const)
            : ("assistant" as const),
        content: item.body,
      }));

      const kbLinks = await db
        .select({ knowledgeBaseId: agentKnowledgeBases.knowledgeBaseId })
        .from(agentKnowledgeBases)
        .where(eq(agentKnowledgeBases.agentId, agent.id));

      let sources: Awaited<ReturnType<typeof retrieveKnowledge>> = [];
      let examples: Awaited<ReturnType<typeof retrieveLearningExamples>> = [];
      try {
        const [retrievedSources, retrievedExamples] = await Promise.all([
          retrieveKnowledge({
            tenantId,
            agentId: agent.id,
            knowledgeBaseIds: kbLinks.map((link) => link.knowledgeBaseId),
            query: input,
          }),
          retrieveLearningExamples({ tenantId, agentId: agent.id, query: input }),
        ]);
        sources = retrievedSources;
        examples = retrievedExamples;
      } catch (error) {
        request.log.warn(
          { err: error },
          "Falha ao obter contexto RAG da sugestão",
        );
      }

      let result: Awaited<ReturnType<typeof generateReply>>;
      try {
        result = await generateReply({
          agent: {
            name: agent.name,
            systemPrompt: agent.systemPrompt,
            persona: agent.persona,
            handoffRules: agent.handoffRules,
            guardrails: agent.guardrails,
            model: agent.model,
            temperature: agent.temperature,
            maxTokens: agent.maxTokens,
          },
          companyName: row.tenant.name,
          message: input,
          history,
          sources,
          examples,
        });
      } catch (error) {
        request.log.error({ err: error }, "Falha ao gerar sugestão");
        throw new AppError(
          "Não foi possível gerar a sugestão. Verifica se o Ollama está disponível.",
          502,
        );
      }

      const body =
        result.reply?.trim() ||
        "Vou encaminhar a tua mensagem para um colega humano. Um momento, por favor.";

      const [draft] = await db
        .insert(messages)
        .values({
          tenantId,
          conversationId: id,
          direction: "outbound",
          author: "bot",
          agentId: agent.id,
          body,
          type: "text",
          status: "draft",
          aiMetadata: {
            source: "manual_suggestion",
            requestedBy: request.authUser!.sub,
            confidence: result.confidence,
            intent: result.intent,
            handoff: result.handoff,
            usedSources: result.usedSources,
            model: result.model,
            latencyMs: result.latencyMs,
            mode: agent.mode,
          },
        })
        .returning();

      const [updatedConversation] = await db
        .update(conversations)
        .set({ status: "pending", updatedAt: new Date() })
        .where(eq(conversations.id, id))
        .returning();

      await publishEvent(tenantId, "message.created", {
        message: draft,
        conversation: updatedConversation,
        contact: row.contact,
      });
      await publishEvent(tenantId, "conversation.updated", {
        conversation: updatedConversation,
      });

      return draft;
    },
  );

  app.post("/:id/messages", async (request, reply) => {
    const auth = request.authUser!;
    const { id } = request.params as { id: string };
    const input = sendMessageSchema.parse(request.body);

    const [row] = await db
      .select({
        conversation: conversations,
        contact: contacts,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(
        and(eq(conversations.id, id), eq(conversations.tenantId, auth.tenantId)),
      )
      .limit(1);
    if (!row) throw notFound("Conversa");
    if (row.contact.optOut) {
      return reply.code(409).send({ error: "Contacto fez opt-out de mensagens" });
    }

    const [message] = await db
      .insert(messages)
      .values({
        tenantId: auth.tenantId,
        conversationId: id,
        direction: "outbound",
        author: "agent",
        authorUserId: auth.sub,
        body: input.body,
        type: "text",
        status: "queued",
        replyToMessageId: input.replyToId ?? null,
      })
      .returning();

    const [updatedConversation] = await db
      .update(conversations)
      .set({
        lastMessageAt: new Date(),
        lastMessagePreview: input.body.slice(0, 160),
        aiEnabled: false,
        // Responder manualmente resolve o handoff: a conversa deixa de estar
        // "a aguardar humano" e fica atribuída a quem respondeu.
        status:
          row.conversation.status === "pending"
            ? "open"
            : row.conversation.status,
        assignedUserId: row.conversation.assignedUserId ?? auth.sub,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, id))
      .returning();

    await enqueue(
      QUEUE_NAMES.outbound,
      { messageId: message.id },
      { jobId: `outbound-${message.id}` },
    );

    // Se havia uma escalação aberta, a resposta humana resolve-a e passa a
    // servir de exemplo de aprendizagem para a IA.
    await captureEscalationAnswer({
      tenantId: auth.tenantId,
      conversationId: id,
      answer: input.body,
    }).catch((err) => {
      console.warn(
        "[conversations] Falha ao registar resposta de escalação:",
        (err as Error).message,
      );
    });

    await publishEvent(auth.tenantId, "message.created", {
      message,
      conversation: updatedConversation,
    });
    await publishEvent(auth.tenantId, "conversation.updated", {
      conversation: updatedConversation,
    });

    return reply.code(201).send(message);
  });
}

/**
 * Fecha a escalação aberta da conversa (se existir) e guarda a resposta humana
 * como exemplo de aprendizagem, para a IA aprender com o apoio da equipa.
 */
async function captureEscalationAnswer(input: {
  tenantId: string;
  conversationId: string;
  answer: string;
}): Promise<void> {
  const [escalation] = await db
    .select()
    .from(escalationRequests)
    .where(
      and(
        eq(escalationRequests.tenantId, input.tenantId),
        eq(escalationRequests.conversationId, input.conversationId),
        // Só fecha pedidos ainda por resolver; cancelados/falhados ficam como estão.
        inArray(escalationRequests.status, [...OPEN_ESCALATION_STATUSES]),
        // Evita apanhar pedidos antigos e associar-lhes uma resposta nova.
        gt(
          escalationRequests.createdAt,
          new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        ),
      ),
    )
    .orderBy(desc(escalationRequests.createdAt))
    .limit(1);
  if (!escalation) return;

  await db
    .update(escalationRequests)
    .set({
      status: "answered",
      answer: input.answer.slice(0, 8000),
      answeredAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(escalationRequests.id, escalation.id));

  const question = escalation.question.trim();
  if (!question) return;

  const [botMessage] = await db
    .select({ agentId: messages.agentId })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, input.conversationId),
        eq(messages.author, "bot"),
        isNotNull(messages.agentId),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);

  let agentId = botMessage?.agentId ?? null;
  if (!agentId) {
    // Sem mensagem do bot (ex.: a geração falhou): usa o agente ativo por
    // omissão para o exemplo ficar disponível ao agente certo.
    const [defaultAgent] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(eq(agents.tenantId, input.tenantId), eq(agents.status, "active")),
      )
      .orderBy(desc(agents.isDefault), desc(agents.version))
      .limit(1);
    agentId = defaultAgent?.id ?? null;
  }
  if (!agentId) return;

  const [example] = await db
    .insert(learningExamples)
    .values({
      tenantId: input.tenantId,
      agentId,
      input: question.slice(0, 4000),
      idealOutput: input.answer.slice(0, 8000),
      source: "escalation",
      isActive: true,
    })
    .returning();

  await enqueue(QUEUE_NAMES.indexExample, { exampleId: example.id }).catch(
    () => undefined,
  );
}
