import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Bot,
  Check,
  CircleAlert,
  Hand,
  LifeBuoy,
  Pencil,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Tag,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  User,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  ConversationDetail,
  ConversationListItem,
  ConversationNote,
  Message,
  Paginated,
  QueueItem,
  QuickReply,
  User as AppUser,
} from "../lib/types";
import {
  Badge,
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  Loading,
  Modal,
  Select,
  Spinner,
  Textarea,
} from "../components/ui";
import {
  ConversationStatus,
  MessageStatus,
} from "../components/StatusBadges";
import {
  contactName,
  cn,
  formatDate,
  formatTime,
  initials,
  relativeTime,
} from "../lib/utils";
import { useEventStream } from "../hooks/useEventStream";
import { useAuth } from "../contexts/AuthContext";

const filters = [
  { key: "", label: "Todas" },
  { key: "open", label: "Abertas" },
  { key: "pending", label: "Humano" },
  { key: "drafts", label: "Sugestões" },
  { key: "closed", label: "Fechadas" },
];

export default function Inbox() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("c");

  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [escalationBusy, setEscalationBusy] = useState<
    "resend" | "cancel" | null
  >(null);
  const [error, setError] = useState("");
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [feedbackTarget, setFeedbackTarget] = useState<Message | null>(null);
  const [feedbackRating, setFeedbackRating] = useState<"good" | "bad">("bad");
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackNotes, setFeedbackNotes] = useState("");
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackDone, setFeedbackDone] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<ConversationNote[]>([]);
  const [team, setTeam] = useState<AppUser[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickPickerOpen, setQuickPickerOpen] = useState(false);
  const [quickManagerOpen, setQuickManagerOpen] = useState(false);
  const [savingQuick, setSavingQuick] = useState(false);
  const [quickBusy, setQuickBusy] = useState<string | null>(null);
  const [quickForm, setQuickForm] = useState<{
    id?: string;
    shortcut: string;
    title: string;
    body: string;
  }>({ shortcut: "", title: "", body: "" });
  const [noteMode, setNoteMode] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const loadConversations = useCallback(async () => {
    if (filter === "drafts") {
      setLoadingList(false);
      return [];
    }
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (filter) params.set("status", filter);
      if (debouncedQuery) params.set("q", debouncedQuery);
      const data = await api.get<Paginated<ConversationListItem>>(
        `/conversations?${params.toString()}`,
      );
      setConversations(data.items);
      setError("");
      return data.items;
    } catch (err) {
      setError((err as Error).message);
      return [];
    } finally {
      setLoadingList(false);
    }
  }, [filter, debouncedQuery]);

  const loadQueue = useCallback(async () => {
    try {
      const items = await api.get<QueueItem[]>("/messages/queue");
      setQueue(items);
    } catch {
      // A fila é complementar; uma falha não deve bloquear a inbox.
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  const loadQuickReplies = useCallback(async () => {
    try {
      const rows = await api.get<QuickReply[]>("/quick-replies");
      setQuickReplies(rows);
    } catch {
      // As respostas rápidas são um extra; não bloqueiam a inbox.
    }
  }, []);

  const loadTeam = useCallback(async () => {
    try {
      const rows = await api.get<AppUser[]>("/users");
      setTeam(rows.filter((member) => member.status === "active"));
    } catch {
      // Sem equipa, a atribuição fica indisponível mas a inbox funciona.
    }
  }, []);

  const loadConversation = useCallback(async (id: string) => {
    setLoadingMessages(true);
    try {
      const [conversationData, messageData, noteData] = await Promise.all([
        api.get<ConversationDetail>(`/conversations/${id}`),
        api.get<Message[]>(`/conversations/${id}/messages?limit=200`),
        api.get<ConversationNote[]>(`/conversations/${id}/notes`),
      ]);
      setDetail(conversationData);
      setMessages(messageData);
      setNotes(noteData);
      await api.post(`/conversations/${id}/read`).catch(() => undefined);
      setConversations((current) =>
        current.map((item) =>
          item.id === id ? { ...item, unreadCount: 0 } : item,
        ),
      );
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    void loadTeam();
    void loadQuickReplies();
  }, [loadTeam, loadQuickReplies]);

  useEffect(() => {
    setNoteMode(false);
    setTagInput("");
    if (!selectedId) {
      setDetail(null);
      setMessages([]);
      setNotes([]);
      return;
    }
    void loadConversation(selectedId);
  }, [selectedId, loadConversation]);

  useEffect(() => {
    if (!selectedId && filter !== "drafts" && conversations.length > 0) {
      setSearchParams({ c: conversations[0].id }, { replace: true });
    }
  }, [conversations, filter, selectedId, setSearchParams]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, notes.length]);

  const selectConversation = (id: string) => {
    setSearchParams({ c: id });
    setEditingId(null);
  };

  useEventStream(
    {
      "message.created": (data: { message: Message }) => {
        if (data?.message?.conversationId === selectedId) {
          setMessages((current) => {
            if (current.some((item) => item.id === data.message.id)) return current;
            return [...current, data.message];
          });
          void api.post(`/conversations/${selectedId}/read`).catch(() => undefined);
        }
        void loadConversations();
        void loadQueue();
      },
      "message.updated": (data: { message: Message }) => {
        if (data?.message?.conversationId === selectedId) {
          setMessages((current) =>
            current.map((item) =>
              item.id === data.message.id ? data.message : item,
            ),
          );
        }
        void loadConversations();
        void loadQueue();
      },
      "note.created": (data: {
        note: ConversationNote;
        conversationId: string;
      }) => {
        if (data?.conversationId === selectedId) {
          setNotes((current) =>
            current.some((item) => item.id === data.note.id)
              ? current
              : [...current, data.note],
          );
        }
      },
      "note.deleted": (data: { noteId: string; conversationId: string }) => {
        if (data?.conversationId === selectedId) {
          setNotes((current) =>
            current.filter((item) => item.id !== data.noteId),
          );
        }
      },
      "conversation.updated": (data: { conversation: any }) => {
        if (data?.conversation?.id === selectedId) {
          setDetail((current) =>
            current
              ? { ...current, conversation: { ...current.conversation, ...data.conversation } }
              : current,
          );
        }
        void loadConversations();
      },
      "handoff.required": () => {
        void loadConversations();
        void loadQueue();
      },
      "escalation.updated": (data: { escalation?: { conversationId?: string } }) => {
        if (
          data?.escalation?.conversationId &&
          data.escalation.conversationId === selectedId
        ) {
          void loadConversation(selectedId);
        }
      },
    },
    true,
  );

  const resolveQuickReply = (value: string) => {
    const match = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(value.trim());
    if (!match) return value;
    const reply = quickReplies.find(
      (item) => item.shortcut === match[1].toLowerCase(),
    );
    if (!reply) return value;
    return match[2] ? `${reply.body}\n${match[2]}` : reply.body;
  };

  const handleAddNote = async () => {
    if (!selectedId || !composer.trim()) return;
    setSending(true);
    try {
      const note = await api.post<ConversationNote>(
        `/conversations/${selectedId}/notes`,
        { body: composer.trim() },
      );
      setNotes((current) =>
        current.some((item) => item.id === note.id)
          ? current
          : [...current, note],
      );
      setComposer("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const handleSend = async () => {
    if (!selectedId || !composer.trim()) return;
    if (noteMode) {
      await handleAddNote();
      return;
    }
    setSending(true);
    try {
      const message = await api.post<Message>(
        `/conversations/${selectedId}/messages`,
        { body: resolveQuickReply(composer.trim()) },
      );
      setMessages((current) => [...current, message]);
      setComposer("");
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                aiEnabled: false,
                status:
                  current.conversation.status === "pending"
                    ? "open"
                    : current.conversation.status,
              },
            }
          : current,
      );
      void loadConversations();
      void loadQueue();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const approve = async (message: Message) => {
    try {
      const updated = await api.post<Message>(`/messages/${message.id}/approve`);
      setMessages((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      void loadQueue();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const reject = async (message: Message) => {
    try {
      const updated = await api.post<Message>(`/messages/${message.id}/reject`);
      setMessages((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      void loadQueue();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const saveEdit = async (message: Message) => {
    if (!editBody.trim()) return;
    try {
      const updated = await api.patch<Message>(`/messages/${message.id}`, {
        body: editBody.trim(),
      });
      setMessages((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setEditingId(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openFeedback = (message: Message, rating: "good" | "bad") => {
    setFeedbackTarget(message);
    setFeedbackRating(rating);
    setFeedbackText(rating === "bad" ? message.body : "");
    setFeedbackNotes("");
  };

  const submitFeedback = async () => {
    if (!feedbackTarget) return;
    setFeedbackSaving(true);
    try {
      const payload: Record<string, unknown> = {
        messageId: feedbackTarget.id,
        rating: feedbackRating,
        notes: feedbackNotes || null,
      };
      if (feedbackRating === "bad" && feedbackText.trim()) {
        payload.correctedResponse = feedbackText.trim();
      }
      const created = await api.post<{ id: string }>("/feedback", payload);
      if (feedbackRating === "bad" && feedbackText.trim()) {
        await api
          .post(`/feedback/${created.id}/promote`, { learningExample: true })
          .catch(() => undefined);
      }
      setFeedbackDone((current) => new Set(current).add(feedbackTarget.id));
      setFeedbackTarget(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFeedbackSaving(false);
    }
  };

  const toggleAi = async () => {
    if (!detail) return;
    try {
      const updated = await api.patch<any>(
        `/conversations/${detail.conversation.id}`,
        { aiEnabled: !detail.conversation.aiEnabled },
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                aiEnabled: updated.aiEnabled,
                status: updated.status,
              },
            }
          : current,
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const takeover = async () => {
    if (!detail) return;
    try {
      const updated = await api.post<any>(
        `/conversations/${detail.conversation.id}/takeover`,
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                aiEnabled: updated.aiEnabled,
                status: updated.status,
                assignedUserId: updated.assignedUserId,
              },
            }
          : current,
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const assignConversation = async (userId: string) => {
    if (!detail) return;
    setAssigning(true);
    try {
      const updated = await api.patch<any>(
        `/conversations/${detail.conversation.id}`,
        { assignedUserId: userId || null },
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                assignedUserId: updated.assignedUserId ?? null,
              },
              assignedName: userId
                ? (team.find((member) => member.id === userId)?.name ?? null)
                : null,
            }
          : current,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAssigning(false);
    }
  };

  const saveTags = async (tags: string[]) => {
    if (!detail) return;
    setTagBusy(true);
    try {
      const updated = await api.put<any>(
        `/conversations/${detail.conversation.id}/tags`,
        { tags },
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                tags: updated.tags ?? [],
              },
            }
          : current,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTagBusy(false);
    }
  };

  const addTag = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    const tag = tagInput.trim();
    if (!tag) return;
    const existing = detail.conversation.tags ?? [];
    if (existing.some((item) => item.toLowerCase() === tag.toLowerCase())) {
      setTagInput("");
      return;
    }
    await saveTags([...existing, tag]);
    setTagInput("");
  };

  const removeTag = (tag: string) => {
    if (!detail) return;
    void saveTags(
      (detail.conversation.tags ?? []).filter((item) => item !== tag),
    );
  };

  const insertQuickReply = (reply: QuickReply) => {
    setComposer((current) =>
      current.trim() ? `${current.trimEnd()}\n${reply.body}` : reply.body,
    );
    setQuickPickerOpen(false);
    setQuickSearch("");
  };

  const openQuickManager = (reply?: QuickReply) => {
    setQuickForm(
      reply
        ? {
            id: reply.id,
            shortcut: reply.shortcut,
            title: reply.title,
            body: reply.body,
          }
        : { shortcut: "", title: "", body: "" },
    );
    setQuickManagerOpen(true);
  };

  const saveQuickReply = async () => {
    if (!quickForm.title.trim() || !quickForm.body.trim()) return;
    setSavingQuick(true);
    setError("");
    try {
      const payload = {
        shortcut: quickForm.shortcut.trim() || undefined,
        title: quickForm.title.trim(),
        body: quickForm.body.trim(),
      };
      if (quickForm.id) {
        await api.patch(`/quick-replies/${quickForm.id}`, payload);
      } else {
        await api.post("/quick-replies", payload);
      }
      setQuickForm({ shortcut: "", title: "", body: "" });
      await loadQuickReplies();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingQuick(false);
    }
  };

  const deleteQuickReply = async (reply: QuickReply) => {
    if (!window.confirm(`Eliminar a resposta rápida "${reply.title}"?`)) return;
    setQuickBusy(reply.id);
    try {
      await api.delete(`/quick-replies/${reply.id}`);
      if (quickForm.id === reply.id) {
        setQuickForm({ shortcut: "", title: "", body: "" });
      }
      await loadQuickReplies();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setQuickBusy(null);
    }
  };

  const deleteNote = async (note: ConversationNote) => {
    if (!selectedId) return;
    try {
      await api.delete(`/conversations/${selectedId}/notes/${note.id}`);
      setNotes((current) => current.filter((item) => item.id !== note.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const escalate = async () => {
    if (!detail) return;
    setEscalating(true);
    setError("");
    try {
      const data = await api.post<{ escalation: any }>(
        `/conversations/${detail.conversation.id}/escalate`,
        {},
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: { ...current.conversation, status: "pending" },
              escalation: data.escalation ?? current.escalation,
            }
          : current,
      );
      void loadConversations();
      void loadQueue();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEscalating(false);
    }
  };

  const escalationAction = async (action: "resend" | "cancel") => {
    if (!detail?.escalation) return;
    setEscalationBusy(action);
    setError("");
    try {
      await api.post(`/escalations/${detail.escalation.id}/${action}`);
      await loadConversation(detail.conversation.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEscalationBusy(null);
    }
  };

  const suggest = async () => {
    if (!detail) return;
    setSuggesting(true);
    try {
      const draft = await api.post<Message>(
        `/conversations/${detail.conversation.id}/suggest`,
      );
      setMessages((current) =>
        current.some((item) => item.id === draft.id)
          ? current
          : [...current, draft],
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              conversation: { ...current.conversation, status: "pending" },
            }
          : current,
      );
      void loadQueue();
      void loadConversations();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSuggesting(false);
    }
  };

  const filteredQuickReplies = useMemo(() => {
    const term = quickSearch.trim().toLowerCase();
    if (!term) return quickReplies;
    return quickReplies.filter((reply) =>
      `${reply.shortcut} ${reply.title} ${reply.body}`
        .toLowerCase()
        .includes(term),
    );
  }, [quickReplies, quickSearch]);

  const grouped = useMemo(() => {
    type Entry =
      | {
          kind: "message";
          id: string;
          createdAt: string;
          message: Message;
        }
      | {
          kind: "note";
          id: string;
          createdAt: string;
          note: ConversationNote;
        };

    const entries: Entry[] = [
      ...messages.map((message) => ({
        kind: "message" as const,
        id: message.id,
        createdAt: message.createdAt,
        message,
      })),
      ...notes.map((note) => ({
        kind: "note" as const,
        id: `note-${note.id}`,
        createdAt: note.createdAt,
        note,
      })),
    ].sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

    const groups: { date: string; items: Entry[] }[] = [];
    for (const entry of entries) {
      const date = formatDate(entry.createdAt);
      const last = groups[groups.length - 1];
      if (last && last.date === date) last.items.push(entry);
      else groups.push({ date, items: [entry] });
    }
    return groups;
  }, [messages, notes]);

  const headerName = detail
    ? contactName({
        name: detail.contact.name,
        pushName: detail.contact.pushName,
        phone: detail.contact.phone,
      })
    : "";

  const hasDraft = messages.some((message) => message.status === "draft");

  return (
    <div className="flex h-full min-h-0">
      <div
        className={cn(
          "flex w-full min-w-0 flex-col border-r border-slate-200 bg-white lg:w-80 xl:w-96",
          selectedId ? "hidden lg:flex" : "flex",
        )}
      >
        <div className="border-b border-slate-200 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Procurar nome, telefone..."
              className="pl-9"
            />
          </div>
          <div className="mt-3 flex gap-1 overflow-x-auto">
            {filters.map((item) => (
              <button
                key={item.key}
                onClick={() => setFilter(item.key)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition",
                  filter === item.key
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {item.key === "drafts" && queue.length > 0
                  ? `${item.label} (${queue.length})`
                  : item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filter === "drafts" ? (
            loadingQueue ? (
              <Loading />
            ) : queue.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="h-8 w-8" />}
                title="Sem sugestões"
                description="Quando a IA gerar um rascunho ou uma mensagem falhar ao enviar, aparece aqui."
              />
            ) : (
              queue.map((item) => (
                <button
                  key={item.id}
                  onClick={() => selectConversation(item.conversationId)}
                  className={cn(
                    "w-full border-b border-slate-100 px-3 py-3 text-left transition hover:bg-slate-50",
                    selectedId === item.conversationId && "bg-brand-50/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {contactName({
                        contactName: item.contactName,
                        contactPushName: item.contactPushName,
                        contactPhone: item.contactPhone,
                      })}
                    </p>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {relativeTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                    {item.body}
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    {item.status === "draft" ? (
                      <Badge tone="yellow">
                        <CircleAlert className="h-3 w-3" /> Rascunho IA
                      </Badge>
                    ) : (
                      <Badge tone="red">
                        <CircleAlert className="h-3 w-3" /> Falhou ao enviar
                      </Badge>
                    )}
                    <span className="text-[11px] text-slate-400">
                      Abrir para resolver
                    </span>
                  </div>
                </button>
              ))
            )
          ) : loadingList ? (
            <Loading />
          ) : conversations.length === 0 ? (
            <EmptyState
              icon={<UserRound className="h-8 w-8" />}
              title="Sem conversas"
              description="Quando um cliente escrever no WhatsApp, a conversa aparece aqui."
            />
          ) : (
            conversations.map((conversation) => (
              <button
                key={conversation.id}
                onClick={() => selectConversation(conversation.id)}
                className={cn(
                  "flex w-full items-start gap-3 border-b border-slate-100 px-3 py-3 text-left transition hover:bg-slate-50",
                  selectedId === conversation.id && "bg-brand-50/60",
                )}
              >
                <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                  {initials(
                    contactName({
                      contactName: conversation.contactName,
                      contactPushName: conversation.contactPushName,
                      contactPhone: conversation.contactPhone,
                    }),
                  )}
                  {conversation.unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold text-white">
                      {conversation.unreadCount}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {contactName({
                        contactName: conversation.contactName,
                        contactPushName: conversation.contactPushName,
                        contactPhone: conversation.contactPhone,
                      })}
                    </p>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {relativeTime(
                        conversation.lastMessageAt ?? conversation.createdAt,
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {conversation.lastMessagePreview ?? "Sem mensagens"}
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    <ConversationStatus status={conversation.status} />
                    {!conversation.aiEnabled && (
                      <Badge tone="purple">
                        <Hand className="h-3 w-3" /> Humano
                      </Badge>
                    )}
                    {conversation.assignedName && (
                      <span className="flex min-w-0 items-center gap-1 text-[11px] text-slate-400">
                        <UserRound className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {conversation.assignedName}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col bg-slate-50",
          selectedId ? "flex" : "hidden lg:flex",
        )}
      >
        {!selectedId || !detail ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon={<MessagesPlaceholder />}
              title="Seleciona uma conversa"
              description="Escolhe uma conversa à esquerda para ver o histórico e responder."
            />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
              <button
                onClick={() => setSearchParams({})}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">
                {initials(headerName)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {headerName}
                  </p>
                  <ConversationStatus status={detail.conversation.status} />
                </div>
                <p className="truncate text-xs text-slate-500">
                  +{detail.contact.phone} · {detail.session.label} ·{" "}
                  {detail.contact.optOut ? "opt-out" : "ativo"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Select
                  value={detail.conversation.assignedUserId ?? ""}
                  onChange={(event) =>
                    void assignConversation(event.target.value)
                  }
                  disabled={assigning}
                  title="Atribuir responsável"
                  className="h-8 w-40 py-0 text-xs"
                >
                  <option value="">Sem responsável</option>
                  {team.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant={detail.conversation.aiEnabled ? "secondary" : "success"}
                  onClick={() => void toggleAi()}
                  title="Ligar/desligar IA nesta conversa"
                >
                  <Bot className="h-4 w-4" />
                  {detail.conversation.aiEnabled ? "IA ligada" : "IA desligada"}
                </Button>
                {detail.conversation.aiEnabled ? (
                  <Button size="sm" variant="ghost" onClick={() => void takeover()}>
                    <Hand className="h-4 w-4" /> Assumir
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void toggleAi()}
                    title="Retomar bot"
                  >
                    <Sparkles className="h-4 w-4" /> Retomar IA
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void escalate()}
                  disabled={escalating}
                  title="Pedir apoio à equipa por WhatsApp/email"
                >
                  {escalating ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <LifeBuoy className="h-4 w-4" />
                  )}
                  Escalar
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-4 py-2">
              <Tag className="h-3.5 w-3.5 text-slate-400" />
              {(detail.conversation.tags ?? []).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => removeTag(tag)}
                    disabled={tagBusy}
                    className="rounded-full p-0.5 hover:bg-sky-100 disabled:opacity-50"
                    title="Remover etiqueta"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <form onSubmit={(event) => void addTag(event)}>
                <Input
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  placeholder="+ etiqueta"
                  disabled={tagBusy}
                  className="h-7 w-28 px-2 py-0 text-xs"
                />
              </form>
              {detail.assignedName && (
                <span className="ml-auto text-[11px] text-slate-500">
                  Responsável: {detail.assignedName}
                </span>
              )}
            </div>

            {error && (
              <div className="px-4 pt-3">
                <ErrorMessage>{error}</ErrorMessage>
              </div>
            )}

            {detail.conversation.status === "pending" && (
              <div className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
                <div className="flex items-start gap-2">
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-amber-800">
                      Aguarda resposta humana
                    </p>
                    <p className="text-xs text-amber-700">
                      {hasDraft
                        ? "Há uma sugestão da IA por aprovar nesta conversa."
                        : "Não há sugestão pendente. Podes pedir uma nova sugestão à IA ou responder manualmente."}
                    </p>
                    {detail.escalation && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-amber-700/90">
                        <span>{escalationStatusLabel(detail.escalation)}</span>
                        {(detail.escalation.status === "pending" ||
                          detail.escalation.status === "notified" ||
                          detail.escalation.status === "unanswered") && (
                          <>
                            <button
                              type="button"
                              className="font-medium underline-offset-2 hover:underline disabled:opacity-60"
                              disabled={escalationBusy !== null}
                              onClick={() => void escalationAction("resend")}
                            >
                              {escalationBusy === "resend"
                                ? "A reenviar..."
                                : "Reenviar"}
                            </button>
                            <button
                              type="button"
                              className="font-medium underline-offset-2 hover:underline disabled:opacity-60"
                              disabled={escalationBusy !== null}
                              onClick={() => void escalationAction("cancel")}
                            >
                              {escalationBusy === "cancel"
                                ? "A cancelar..."
                                : "Cancelar"}
                            </button>
                          </>
                        )}
                        {(detail.escalation.status === "failed" ||
                          detail.escalation.status === "skipped") && (
                          <button
                            type="button"
                            className="font-medium underline-offset-2 hover:underline disabled:opacity-60"
                            disabled={escalationBusy !== null}
                            onClick={() => void escalationAction("resend")}
                          >
                            {escalationBusy === "resend"
                              ? "A tentar..."
                              : "Tentar novamente"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {!hasDraft && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void suggest()}
                      disabled={suggesting}
                      title="Gerar uma nova sugestão da IA"
                    >
                      {suggesting ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      Gerar sugestão
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              {loadingMessages ? (
                <Loading label="A carregar mensagens..." />
              ) : messages.length === 0 ? (
                <EmptyState title="Sem mensagens" />
              ) : (
                <div className="space-y-4">
                  {grouped.map((group) => (
                    <div key={group.date} className="space-y-2">
                      <div className="flex justify-center">
                        <span className="rounded-full bg-white px-3 py-1 text-[11px] text-slate-400 shadow-sm">
                          {group.date}
                        </span>
                      </div>
                      {group.items.map((entry) =>
                        entry.kind === "note" ? (
                          <NoteBubble
                            key={entry.id}
                            note={entry.note}
                            canDelete={
                              user?.role === "owner" ||
                              user?.role === "admin" ||
                              entry.note.authorUserId === user?.id
                            }
                            onDelete={() => void deleteNote(entry.note)}
                          />
                        ) : (
                          <MessageBubble
                            key={entry.id}
                            message={entry.message}
                            editing={editingId === entry.message.id}
                            editBody={editBody}
                            setEditBody={setEditBody}
                            onEdit={() => {
                              setEditingId(entry.message.id);
                              setEditBody(entry.message.body);
                            }}
                            onCancelEdit={() => setEditingId(null)}
                            onSaveEdit={() => void saveEdit(entry.message)}
                            onApprove={() => void approve(entry.message)}
                            onReject={() => void reject(entry.message)}
                            onFeedback={(rating) =>
                              openFeedback(entry.message, rating)
                            }
                            feedbackDone={feedbackDone.has(entry.message.id)}
                          />
                        ),
                      )}
                    </div>
                  ))}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 bg-white p-3">
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setQuickPickerOpen(true)}
                  title="Inserir uma resposta rápida"
                >
                  <Zap className="h-3.5 w-3.5" /> Respostas rápidas
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openQuickManager()}
                  title="Gerir respostas rápidas"
                >
                  <Pencil className="h-3.5 w-3.5" /> Gerir
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setNoteMode((current) => !current)}
                  className={
                    noteMode
                      ? "border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      : undefined
                  }
                  title="Alternar entre mensagem ao cliente e nota interna"
                >
                  <StickyNote className="h-3.5 w-3.5" />
                  {noteMode ? "Nota interna" : "Modo nota"}
                </Button>
                {noteMode && (
                  <Badge tone="yellow">
                    <StickyNote className="h-3 w-3" /> Só a equipa vê
                  </Badge>
                )}
              </div>
              <div className="flex items-end gap-2">
                <Textarea
                  value={composer}
                  onChange={(event) => setComposer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    noteMode
                      ? "Nota interna (não é enviada ao cliente)..."
                      : "Escreve uma mensagem... (Enter envia, Shift+Enter nova linha)"
                  }
                  className={cn(
                    "min-h-[44px] max-h-40",
                    noteMode && "border-amber-300 bg-amber-50",
                  )}
                  rows={2}
                />
                <Button
                  onClick={() => void handleSend()}
                  disabled={sending || !composer.trim()}
                  variant={noteMode ? "secondary" : "primary"}
                  className={cn(
                    "h-11",
                    noteMode &&
                      "border-amber-300 bg-amber-100 text-amber-900 hover:bg-amber-200",
                  )}
                  title={noteMode ? "Guardar nota interna" : "Enviar mensagem"}
                >
                  {sending ? (
                    <Spinner className="h-4 w-4" />
                  ) : noteMode ? (
                    <StickyNote className="h-4 w-4" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal
        open={quickPickerOpen}
        onClose={() => {
          setQuickPickerOpen(false);
          setQuickSearch("");
        }}
        title="Respostas rápidas"
        description="Clica para inserir no campo de mensagem. Também podes escrever /atalho e enviar."
        size="lg"
        footer={
          <Button
            variant="secondary"
            onClick={() => {
              setQuickPickerOpen(false);
              setQuickSearch("");
              openQuickManager();
            }}
          >
            <Pencil className="h-4 w-4" /> Gerir respostas
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={quickSearch}
              onChange={(event) => setQuickSearch(event.target.value)}
              placeholder="Procurar por atalho, título ou texto..."
              className="pl-9"
            />
          </div>
          {filteredQuickReplies.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">
              Sem respostas rápidas. Cria uma em «Gerir respostas».
            </p>
          ) : (
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {filteredQuickReplies.map((reply) => (
                <button
                  key={reply.id}
                  type="button"
                  onClick={() => insertQuickReply(reply)}
                  className="w-full px-3 py-2 text-left transition hover:bg-slate-50"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="blue">/{reply.shortcut}</Badge>
                    <span className="text-sm font-medium text-slate-800">
                      {reply.title}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                    {reply.body}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={quickManagerOpen}
        onClose={() => {
          setQuickManagerOpen(false);
          setQuickForm({ shortcut: "", title: "", body: "" });
        }}
        title="Gerir respostas rápidas"
        description="Textos reutilizáveis para responder mais depressa, sem perder o tom da marca."
        size="lg"
      >
        <div className="space-y-4">
          <div className="space-y-3 rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-800">
              {quickForm.id ? "Editar resposta" : "Nova resposta"}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Título">
                <Input
                  value={quickForm.title}
                  onChange={(event) =>
                    setQuickForm((current) => ({
                      ...current,
                      title: event.target.value,
                    }))
                  }
                  placeholder="Horário de atendimento"
                />
              </Field>
              <Field label="Atalho (opcional)" hint="Ex.: preco, horario">
                <Input
                  value={quickForm.shortcut}
                  onChange={(event) =>
                    setQuickForm((current) => ({
                      ...current,
                      shortcut: event.target.value,
                    }))
                  }
                  placeholder="horario"
                />
              </Field>
            </div>
            <Field label="Mensagem">
              <Textarea
                rows={4}
                value={quickForm.body}
                onChange={(event) =>
                  setQuickForm((current) => ({
                    ...current,
                    body: event.target.value,
                  }))
                }
                placeholder="Atendemos de segunda a sexta, das 8h às 17h."
              />
            </Field>
            <div className="flex justify-end gap-2">
              {quickForm.id && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setQuickForm({ shortcut: "", title: "", body: "" })
                  }
                >
                  Cancelar edição
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => void saveQuickReply()}
                disabled={
                  savingQuick ||
                  !quickForm.title.trim() ||
                  !quickForm.body.trim()
                }
              >
                {savingQuick && <Spinner className="h-4 w-4" />}
                {quickForm.id ? "Guardar" : "Adicionar"}
              </Button>
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-800">
              Existentes ({quickReplies.length})
            </p>
            {quickReplies.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-400">
                Ainda não há respostas rápidas.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {quickReplies.map((reply) => (
                  <div
                    key={reply.id}
                    className="flex items-start gap-2 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="blue">/{reply.shortcut}</Badge>
                        <span className="text-sm font-medium text-slate-800">
                          {reply.title}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                        {reply.body}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Editar"
                      onClick={() => openQuickManager(reply)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Eliminar"
                      disabled={quickBusy === reply.id}
                      onClick={() => void deleteQuickReply(reply)}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={!!feedbackTarget}
        onClose={() => setFeedbackTarget(null)}
        title="Ensinar o agente"
        description="O teu feedback melhora as próximas respostas deste agente."
        footer={
          <>
            <Button variant="secondary" onClick={() => setFeedbackTarget(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void submitFeedback()} disabled={feedbackSaving}>
              {feedbackSaving && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Guardar feedback
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Resposta original
            </p>
            <p className="mt-1 whitespace-pre-wrap">{feedbackTarget?.body}</p>
          </div>

          <div>
            <p className="label">Classificação</p>
            <div className="flex gap-2">
              <Button
                variant={feedbackRating === "good" ? "success" : "secondary"}
                size="sm"
                onClick={() => setFeedbackRating("good")}
              >
                <ThumbsUp className="h-4 w-4" /> Boa
              </Button>
              <Button
                variant={feedbackRating === "bad" ? "danger" : "secondary"}
                size="sm"
                onClick={() => setFeedbackRating("bad")}
              >
                <ThumbsDown className="h-4 w-4" /> Má
              </Button>
            </div>
          </div>

          {feedbackRating === "bad" && (
            <div>
              <label className="label">Resposta correta</label>
              <Textarea
                value={feedbackText}
                onChange={(event) => setFeedbackText(event.target.value)}
                placeholder="Escreve a resposta ideal..."
              />
              <p className="mt-1 text-xs text-slate-400">
                Será guardada como exemplo de aprendizagem aprovado.
              </p>
            </div>
          )}

          <div>
            <label className="label">Notas (opcional)</label>
            <Input
              value={feedbackNotes}
              onChange={(event) => setFeedbackNotes(event.target.value)}
              placeholder="Contexto para a equipa..."
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

function NoteBubble({
  note,
  canDelete,
  onDelete,
}: {
  note: ConversationNote;
  canDelete: boolean;
  onDelete: () => void;
}) {
  return (
    <div className="flex justify-center">
      <div className="w-full max-w-[85%] rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 shadow-sm sm:max-w-[70%]">
        <div className="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-wide text-amber-600">
          <StickyNote className="h-3 w-3" />
          <span>Nota interna</span>
          <span>{note.authorName ?? "Equipa"}</span>
          <span>{formatTime(note.createdAt)}</span>
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="ml-auto rounded p-0.5 hover:bg-amber-100"
              title="Eliminar nota"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
        <p className="whitespace-pre-wrap break-words">{note.body}</p>
      </div>
    </div>
  );
}

function MessageBubble({
  message,
  editing,
  editBody,
  setEditBody,
  onEdit,
  onCancelEdit,
  onSaveEdit,
  onApprove,
  onReject,
  onFeedback,
  feedbackDone,
}: {
  message: Message;
  editing: boolean;
  editBody: string;
  setEditBody: (value: string) => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onApprove: () => void;
  onReject: () => void;
  onFeedback: (rating: "good" | "bad") => void;
  feedbackDone: boolean;
}) {
  const isOutbound = message.direction === "outbound";
  const isDraft = message.status === "draft";
  const ai = message.aiMetadata ?? {};
  const confidence = typeof ai.confidence === "number" ? ai.confidence : null;
  const usedSources = Array.isArray(ai.usedSources) ? ai.usedSources : [];

  return (
    <div className={cn("flex gap-2", isOutbound ? "justify-end" : "justify-start")}>
      {!isOutbound && (
        <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-slate-500 shadow-sm">
          <User className="h-4 w-4" />
        </div>
      )}
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm sm:max-w-[70%]",
          isOutbound
            ? "bg-brand-600 text-white"
            : "border border-slate-200 bg-white text-slate-800",
          isDraft && "border-2 border-dashed border-amber-300 bg-amber-50 text-slate-800",
        )}
      >
        <div className="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-wide">
          <span className={cn(isOutbound && !isDraft ? "text-brand-100" : "text-slate-400")}>
            {message.author === "bot" ? "Agente IA" : message.author === "agent" ? "Equipa" : "Cliente"}
          </span>
          <span className={cn(isOutbound && !isDraft ? "text-brand-200" : "text-slate-300")}>
            {formatTime(message.createdAt)}
          </span>
          {message.author === "bot" && confidence !== null && (
            <span className={cn(isOutbound && !isDraft ? "text-brand-100" : "text-slate-400")}>
              {Math.round(confidence * 100)}%
            </span>
          )}
          {ai.handoff && (
            <span className="flex items-center gap-1 text-amber-500">
              <ShieldAlert className="h-3 w-3" /> handoff
            </span>
          )}
        </div>

        {message.mediaUrl && message.mediaMime?.startsWith("image/") ? (
          <img
            src={`${(import.meta.env.VITE_API_URL as string) ?? "http://localhost:3333"}${message.mediaUrl}`}
            alt="Mídia"
            className="mb-2 max-h-64 rounded-lg"
          />
        ) : message.mediaUrl ? (
          <a
            href={`${(import.meta.env.VITE_API_URL as string) ?? "http://localhost:3333"}${message.mediaUrl}`}
            target="_blank"
            rel="noreferrer"
            className="mb-2 block underline"
          >
            {message.mediaFilename ?? "Abrir ficheiro"}
          </a>
        ) : null}

        {editing ? (
          <div className="space-y-2">
            <Textarea
              value={editBody}
              onChange={(event) => setEditBody(event.target.value)}
              className="bg-white text-slate-800"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={onCancelEdit}>
                Cancelar
              </Button>
              <Button size="sm" onClick={onSaveEdit}>
                Guardar
              </Button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words">{message.body}</p>
        )}

        {usedSources.length > 0 && message.author === "bot" && (
          <p
            className={cn(
              "mt-2 text-[10px]",
              isOutbound && !isDraft ? "text-brand-100" : "text-slate-400",
            )}
          >
            Fontes: {usedSources.slice(0, 3).join(", ")}
          </p>
        )}

        {isDraft && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-amber-200 pt-2">
            <Badge tone="yellow">
              <CircleAlert className="h-3 w-3" /> Rascunho IA
            </Badge>
            <Button size="sm" variant="success" onClick={onApprove}>
              <Check className="h-3.5 w-3.5" /> Aprovar e enviar
            </Button>
            <Button size="sm" variant="secondary" onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" /> Editar
            </Button>
            <Button size="sm" variant="ghost" onClick={onReject}>
              <X className="h-3.5 w-3.5" /> Rejeitar
            </Button>
          </div>
        )}

        {isOutbound && message.status === "failed" && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-red-200 pt-2">
            <Badge tone="red">
              <CircleAlert className="h-3 w-3" /> Falhou ao enviar
            </Badge>
            <Button size="sm" variant="success" onClick={onApprove}>
              <Send className="h-3.5 w-3.5" /> Reenviar
            </Button>
            <Button size="sm" variant="ghost" onClick={onReject}>
              <X className="h-3.5 w-3.5" /> Descartar
            </Button>
            {typeof ai.sendError === "string" && (
              <span className="w-full text-[10px] text-red-500">
                {ai.sendError}
              </span>
            )}
          </div>
        )}

        {message.author === "bot" && !isDraft && message.status !== "failed" && (
          <div
            className={cn(
              "mt-2 flex items-center gap-1",
              isOutbound ? "text-brand-100" : "text-slate-400",
            )}
          >
            <button
              onClick={() => onFeedback("good")}
              className="rounded p-1 hover:bg-black/10"
              title="Boa resposta"
            >
              <ThumbsUp className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => onFeedback("bad")}
              className="rounded p-1 hover:bg-black/10"
              title="Resposta má / corrigir"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>
            {feedbackDone && <span className="text-[10px]">Feedback registado</span>}
            <span className="ml-auto">
              <MessageStatus status={message.status} />
            </span>
          </div>
        )}

        {message.author !== "bot" && isOutbound && (
          <div className="mt-1 flex justify-end">
            <MessageStatus status={message.status} />
          </div>
        )}
      </div>
    </div>
  );
}

function MessagesPlaceholder() {
  return <UserRound className="h-10 w-10" />;
}

function escalationStatusLabel(
  escalation: NonNullable<ConversationDetail["escalation"]>,
): string {
  const who = escalation.assignedName ? ` (${escalation.assignedName})` : "";
  const channel = escalation.channel === "email" ? "email" : "WhatsApp";
  switch (escalation.status) {
    case "notified": {
      if (escalation.metadata?.slaPausedAt) {
        return escalation.assignedName
          ? `Assumido por ${escalation.assignedName} — lembretes do SLA em pausa.`
          : "Assumido — lembretes do SLA em pausa.";
      }
      if (escalation.escalatedAt) {
        const info = escalation.metadata?.slaEscalated as
          | { userName?: string | null; noRecipient?: boolean }
          | undefined;
        if (info?.noRecipient) {
          return `Sem resposta ${relativeTime(
            escalation.escalatedAt,
          )}; não havia segundo responsável disponível.`;
        }
        return `Sem resposta — escalado${
          info?.userName ? ` para ${info.userName}` : ""
        } ${relativeTime(escalation.escalatedAt)}.`;
      }
      if (escalation.remindedAt) {
        return `Equipa notificada por ${channel}${who}; lembrete enviado ${relativeTime(
          escalation.remindedAt,
        )}.`;
      }
      return `Equipa notificada por ${channel}${who}.`;
    }
    case "answered":
      return "Resposta da equipa registada e guardada como conhecimento.";
    case "unanswered": {
      if (escalation.metadata?.slaPausedAt) {
        return escalation.assignedName
          ? `Assumido por ${escalation.assignedName} — pedido sem resposta, a ser tratado.`
          : "Assumido — pedido sem resposta, a ser tratado.";
      }
      const info = escalation.metadata?.slaEscalated as
        | {
            userName?: string | null;
            noRecipient?: boolean;
            error?: string | null;
          }
        | undefined;
      if (info?.noRecipient) {
        return escalation.escalatedAt
          ? `Sem resposta desde ${relativeTime(
              escalation.escalatedAt,
            )} — não havia segundo responsável disponível.`
          : "Sem resposta — o SLA terminou sem segundo responsável disponível.";
      }
      const error = info?.error ? ` (falha: ${info.error})` : "";
      return escalation.escalatedAt
        ? `Sem resposta — segundo aviso${
            info?.userName ? ` para ${info.userName}` : ""
          } ${relativeTime(escalation.escalatedAt)}${error}.`
        : "Sem resposta — o SLA terminou sem resposta da equipa.";
    }
    case "failed":
      return `Não foi possível notificar a equipa${
        escalation.error ? `: ${escalation.error}` : "."
      }`;
    case "skipped":
      return `Escalação não enviada${
        escalation.error ? `: ${escalation.error}` : " (sem canal disponível)."
      }`;
    default:
      return "Pedido de apoio à equipa em processamento.";
  }
}
