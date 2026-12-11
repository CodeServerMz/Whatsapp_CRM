import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Hand,
  LifeBuoy,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  EscalationListItem,
  EscalationsResponse,
} from "../lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Input,
  Loading,
  PageHeader,
  Spinner,
} from "../components/ui";
import { contactName, formatDateTime, relativeTime } from "../lib/utils";
import { useEventStream } from "../hooks/useEventStream";

const filters = [
  { key: "open", label: "Em aberto" },
  { key: "answered", label: "Respondidas" },
  { key: "failed", label: "Com falhas" },
  { key: "cancelled", label: "Canceladas" },
  { key: "", label: "Todas" },
];

const emptyCounts = {
  open: 0,
  answered: 0,
  failed: 0,
  cancelled: 0,
  total: 0,
};

export default function Escalations() {
  const navigate = useNavigate();
  const [items, setItems] = useState<EscalationListItem[]>([]);
  const [counts, setCounts] = useState(emptyCounts);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("open");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (filter) params.set("status", filter);
      if (query.trim()) params.set("q", query.trim());
      const data = await api.get<EscalationsResponse>(
        `/escalations?${params.toString()}`,
      );
      setItems(data.items);
      setCounts(data.counts ?? emptyCounts);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filter, query]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  useEventStream(
    {
      "escalation.updated": () => void load(),
      "handoff.required": () => void load(),
    },
    true,
  );

  const runAction = async (
    item: EscalationListItem,
    action: "resend" | "cancel" | "claim",
  ) => {
    setBusy(`${item.id}:${action}`);
    setError("");
    try {
      await api.post(`/escalations/${item.id}/${action}`);
      if (action === "claim") {
        navigate(`/inbox?c=${item.conversationId}`);
        return;
      }
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Escalações"
        description="Pedidos de apoio da IA à equipa, num só lugar. Reenvia, assume ou cancela sem abrir cada conversa."
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Em aberto
          </p>
          <p className="mt-2 text-2xl font-semibold text-amber-600">
            {counts.open}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Respondidas
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-600">
            {counts.answered}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Com falhas
          </p>
          <p className="mt-2 text-2xl font-semibold text-red-500">
            {counts.failed}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Total
          </p>
          <p className="mt-2 text-2xl font-semibold">{counts.total}</p>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
          <div className="flex flex-wrap gap-1.5">
            {filters.map((item) => (
              <button
                key={item.key}
                onClick={() => setFilter(item.key)}
                className={
                  filter === item.key
                    ? "rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white"
                    : "rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200"
                }
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Procurar cliente ou pergunta..."
              className="pl-9"
            />
          </div>
        </div>

        {loading ? (
          <Loading />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<LifeBuoy className="h-10 w-10" />}
            title="Sem escalações"
            description="Quando a IA não consegue responder e precisa de apoio humano, o pedido aparece aqui."
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item) => {
              const meta = statusMeta(item.status);
              const isOpen = item.status === "pending" || item.status === "notified";
              const canResend =
                item.status === "failed" ||
                item.status === "skipped" ||
                isOpen;
              const canCancel = isOpen;
              return (
                <div key={item.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <Badge tone={item.channel === "email" ? "purple" : "green"}>
                          {item.channel === "email" ? (
                            <>
                              <Mail className="h-3 w-3" /> Email
                            </>
                          ) : (
                            <>
                              <MessageCircle className="h-3 w-3" /> WhatsApp
                            </>
                          )}
                        </Badge>
                        {isOpen && (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                            <Clock className="h-3 w-3" />
                            {relativeTime(item.createdAt)} à espera
                          </span>
                        )}
                        {item.status === "answered" && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            {formatDateTime(item.answeredAt)}
                          </span>
                        )}
                      </div>

                      <div className="mt-2">
                        <p className="font-medium text-slate-800">
                          {contactName(item)}{" "}
                          <span className="text-xs font-normal text-slate-400">
                            +{item.contactPhone}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {reasonLabel(item.reason)}
                          {item.assignedName
                            ? ` · Responsável: ${item.assignedName}`
                            : ""}
                        </p>
                        {slaStatus(item) && (
                          <p
                            className={
                              item.escalatedAt
                                ? "mt-1 inline-flex items-start gap-1 text-xs text-red-600"
                                : "mt-1 inline-flex items-start gap-1 text-xs text-amber-700"
                            }
                          >
                            {item.escalatedAt ? (
                              <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                            ) : (
                              <Clock className="mt-0.5 h-3 w-3 shrink-0" />
                            )}
                            {slaStatus(item)}
                          </p>
                        )}
                      </div>

                      <blockquote className="mt-2 rounded-lg border-l-2 border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                        {item.question || "(sem texto)"}
                      </blockquote>

                      {item.answer && (
                        <div className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-600">
                            Resposta da equipa
                          </p>
                          <p className="mt-1 whitespace-pre-wrap">{item.answer}</p>
                        </div>
                      )}

                      {item.error && (
                        <p className="mt-2 inline-flex items-start gap-1 text-xs text-red-600">
                          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                          {item.error}
                        </p>
                      )}

                      {item.context && (
                        <details className="mt-2 text-xs text-slate-500">
                          <summary className="cursor-pointer select-none font-medium text-slate-500 hover:text-slate-700">
                            Ver contexto recente
                          </summary>
                          <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 font-sans">
                            {item.context}
                          </pre>
                        </details>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Link
                        to={`/inbox?c=${item.conversationId}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Abrir conversa
                      </Link>
                      {isOpen && (
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => void runAction(item, "claim")}
                          disabled={busy === `${item.id}:claim`}
                          title="Atribuir a conversa a mim e desligar a IA"
                        >
                          {busy === `${item.id}:claim` ? (
                            <Spinner className="h-3.5 w-3.5 border-white/40 border-t-white" />
                          ) : (
                            <Hand className="h-3.5 w-3.5" />
                          )}
                          Assumir
                        </Button>
                      )}
                      {canResend && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void runAction(item, "resend")}
                          disabled={busy === `${item.id}:resend`}
                          title="Notificar novamente a equipa"
                        >
                          {busy === `${item.id}:resend` ? (
                            <Spinner className="h-3.5 w-3.5" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Reenviar
                        </Button>
                      )}
                      {canCancel && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void runAction(item, "cancel")}
                          disabled={busy === `${item.id}:cancel`}
                          title="Cancelar esta escalação"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Cancelar
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

function statusMeta(status: string): {
  label: string;
  tone: "green" | "yellow" | "red" | "blue" | "slate" | "purple";
} {
  switch (status) {
    case "pending":
      return { label: "Pendente", tone: "yellow" };
    case "notified":
      return { label: "Equipa avisada", tone: "blue" };
    case "answered":
      return { label: "Respondida", tone: "green" };
    case "failed":
      return { label: "Falhou", tone: "red" };
    case "skipped":
      return { label: "Não enviada", tone: "slate" };
    case "cancelled":
      return { label: "Cancelada", tone: "slate" };
    default:
      return { label: status, tone: "slate" };
  }
}

function reasonLabel(reason: string | null): string {
  switch (reason) {
    case "ia":
      return "A IA pediu apoio humano";
    case "erro_ia":
      return "Erro ao gerar resposta da IA";
    case "sem_agente_ativo":
      return "Sem agente ativo";
    case "playbook":
      return "O playbook pediu encaminhamento";
    case "manual":
      return "Pedido manual de um agente";
    default:
      return reason ?? "Escalação";
  }
}

function slaStatus(item: EscalationListItem): string | null {
  if (item.status !== "pending" && item.status !== "notified") return null;

  if (item.metadata?.slaPausedAt) {
    return item.assignedName
      ? `Assumido por ${item.assignedName} — lembretes do SLA em pausa.`
      : "Assumido — lembretes do SLA em pausa.";
  }

  if (item.escalatedAt) {
    const info = item.metadata?.slaEscalated as
      | {
          userName?: string | null;
          error?: string | null;
          noRecipient?: boolean;
        }
      | undefined;
    if (info?.noRecipient) {
      return `Sem resposta ${relativeTime(item.escalatedAt)} — não havia segundo responsável disponível.`;
    }
    const who = info?.userName ? ` para ${info.userName}` : "";
    const error = info?.error ? ` (falha: ${info.error})` : "";
    return `Sem resposta — escalado${who} ${relativeTime(item.escalatedAt)}${error}`;
  }

  if (item.remindedAt) {
    const info = item.metadata?.slaReminder as
      | { error?: string | null }
      | undefined;
    const error = info?.error ? ` (falha: ${info.error})` : "";
    return `Lembrete enviado ${relativeTime(item.remindedAt)}${error}`;
  }

  return null;
}
