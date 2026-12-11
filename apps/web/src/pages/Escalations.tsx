import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Download,
  Hand,
  History,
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
  EscalationMetrics,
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
  Select,
  Spinner,
} from "../components/ui";
import {
  contactName,
  formatDateTime,
  formatMinutes,
  relativeTime,
} from "../lib/utils";
import { useEventStream } from "../hooks/useEventStream";

const filters = [
  { key: "open", label: "Em aberto" },
  { key: "unanswered", label: "Sem resposta" },
  { key: "answered", label: "Respondidas" },
  { key: "failed", label: "Com falhas" },
  { key: "cancelled", label: "Canceladas" },
  { key: "", label: "Todas" },
];

const PAGE_SIZE = 25;

const emptyCounts = {
  open: 0,
  answered: 0,
  unanswered: 0,
  failed: 0,
  cancelled: 0,
  total: 0,
};

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysAgo(days: number): string {
  return isoDate(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

export default function Escalations() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [items, setItems] = useState<EscalationListItem[]>([]);
  const [counts, setCounts] = useState(emptyCounts);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState(() => {
    const status = searchParams.get("status");
    return status && filters.some((item) => item.key === status)
      ? status
      : "open";
  });
  const [query, setQuery] = useState("");
  const [assigned, setAssigned] = useState("");
  const [listFrom, setListFrom] = useState("");
  const [listTo, setListTo] = useState("");
  const [page, setPage] = useState(0);
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<EscalationMetrics | null>(null);
  const [metricsFrom, setMetricsFrom] = useState(daysAgo(30));
  const [metricsTo, setMetricsTo] = useState(isoDate(new Date()));
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [metricsError, setMetricsError] = useState("");

  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (filter) params.set("status", filter);
      if (query.trim()) params.set("q", query.trim());
      if (assigned) params.set("assignedUserId", assigned);
      if (listFrom) params.set("from", listFrom);
      if (listTo) params.set("to", listTo);
      const data = await api.get<EscalationsResponse>(
        `/escalations?${params.toString()}`,
      );
      if (seq !== loadSeq.current) return;
      setItems(data.items);
      setTotal(data.total ?? data.items.length);
      setCounts(data.counts ?? emptyCounts);
      // Se a página atual ficou vazia (ex.: item resolvido), recua uma página.
      if (data.items.length === 0 && page > 0) {
        setPage((current) => Math.max(0, current - 1));
      }
      setError("");
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError((err as Error).message);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [filter, query, assigned, listFrom, listTo, page]);

  useEffect(() => {
    api
      .get<{ id: string; name: string }[]>("/users")
      .then((rows) => setTeam(rows.map(({ id, name }) => ({ id, name }))))
      .catch(() => undefined);
  }, []);

  // Qualquer mudança de filtro volta à primeira página.
  useEffect(() => {
    setPage(0);
  }, [filter, query, assigned, listFrom, listTo]);

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    try {
      const params = new URLSearchParams({
        from: metricsFrom,
        to: metricsTo,
      });
      const data = await api.get<EscalationMetrics>(
        `/escalations/metrics?${params.toString()}`,
      );
      setMetrics(data);
      setMetricsError("");
    } catch (err) {
      setMetricsError((err as Error).message);
    } finally {
      setMetricsLoading(false);
    }
  }, [metricsFrom, metricsTo]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const timer = setTimeout(() => void loadMetrics(), 250);
    return () => clearTimeout(timer);
  }, [loadMetrics]);

  useEventStream(
    {
      "escalation.updated": () => {
        void load();
        void loadMetrics();
      },
      "handoff.required": () => void load(),
    },
    true,
  );

  const exportCsv = () => {
    const header = [
      "id",
      "criado_em",
      "cliente",
      "telefone",
      "canal",
      "estado",
      "motivo",
      "responsavel",
      "pergunta",
      "resposta",
      "notificado_em",
      "lembrete_em",
      "segundo_aviso_em",
      "respondido_em",
    ];
    const rows = items.map((item) => [
      item.id,
      item.createdAt,
      contactName(item),
      item.contactPhone,
      item.channel,
      item.status,
      reasonLabel(item.reason),
      item.assignedName ?? "",
      item.question,
      item.answer ?? "",
      item.notifiedAt ?? "",
      item.remindedAt ?? "",
      item.escalatedAt ?? "",
      item.answeredAt ?? "",
    ]);
    const escape = (value: unknown) =>
      `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [header, ...rows]
      .map((row) => row.map(escape).join(";"))
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `escalacoes-${metricsFrom}-a-${metricsTo}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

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
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={exportCsv}
            disabled={items.length === 0}
            title="Exportar as escalações visíveis para CSV"
          >
            <Download className="h-3.5 w-3.5" /> Exportar CSV
          </Button>
        }
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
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
            Sem resposta
          </p>
          <p className="mt-2 text-2xl font-semibold text-red-500">
            {counts.unanswered}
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

      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-800">
              Métricas de SLA
            </p>
            <p className="text-xs text-slate-500">
              Tempo até à resposta da equipa e cumprimento do alvo de{" "}
              {metrics?.slaMinutes ?? "—"} min.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-500">
              De
              <Input
                type="date"
                value={metricsFrom}
                max={metricsTo}
                onChange={(event) => setMetricsFrom(event.target.value)}
                className="mt-1 w-36"
              />
            </label>
            <label className="text-xs text-slate-500">
              Até
              <Input
                type="date"
                value={metricsTo}
                min={metricsFrom}
                onChange={(event) => setMetricsTo(event.target.value)}
                className="mt-1 w-36"
              />
            </label>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadMetrics()}
              disabled={metricsLoading}
            >
              {metricsLoading ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Atualizar
            </Button>
          </div>
        </div>

        {metricsError && (
          <p className="mt-2 text-xs text-red-600">{metricsError}</p>
        )}

        {metrics && (
          <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric
                label="Tempo médio"
                value={formatMinutes(metrics.response.avgMinutes)}
                hint={`${metrics.response.answered} respondidas`}
              />
              <Metric
                label="Mediana"
                value={formatMinutes(metrics.response.medianMinutes)}
                hint="Metade das respostas abaixo deste tempo"
              />
              <Metric
                label="Dentro do SLA"
                value={
                  metrics.response.withinSlaPct === null
                    ? "—"
                    : `${metrics.response.withinSlaPct}%`
                }
                hint={`${metrics.response.withinSla}/${metrics.response.answered} dentro de ${metrics.slaMinutes} min`}
                tone={
                  metrics.response.withinSlaPct === null
                    ? undefined
                    : metrics.response.withinSlaPct >= 80
                      ? "green"
                      : metrics.response.withinSlaPct >= 50
                        ? "amber"
                        : "red"
                }
              />
              <Metric
                label="Sem resposta"
                value={String(metrics.totals.unanswered)}
                hint={`${metrics.totals.open} pedidos em aberto`}
                tone={metrics.totals.unanswered > 0 ? "red" : "green"}
              />
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Por responsável
                </p>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500">
                        <th className="py-1 pr-3 font-medium">Responsável</th>
                        <th className="py-1 pr-3 font-medium">Total</th>
                        <th className="py-1 pr-3 font-medium">Respondidas</th>
                        <th className="py-1 pr-3 font-medium">Sem resposta</th>
                        <th className="py-1 font-medium">Tempo médio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.byResponsible.map((row) => (
                        <tr
                          key={row.userId ?? "sem-responsavel"}
                          className="border-t border-slate-100 text-slate-700"
                        >
                          <td className="py-1.5 pr-3">
                            {row.name ?? "Sem responsável"}
                          </td>
                          <td className="py-1.5 pr-3">{row.total}</td>
                          <td className="py-1.5 pr-3 text-emerald-700">
                            {row.answered}
                          </td>
                          <td className="py-1.5 pr-3 text-red-600">
                            {row.unanswered}
                          </td>
                          <td className="py-1.5">
                            {formatMinutes(row.avgMinutes)}
                          </td>
                        </tr>
                      ))}
                      {metrics.byResponsible.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-2 text-slate-400"
                          >
                            Sem dados no período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Por canal
                </p>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-500">
                        <th className="py-1 pr-3 font-medium">Canal</th>
                        <th className="py-1 pr-3 font-medium">Total</th>
                        <th className="py-1 pr-3 font-medium">Respondidas</th>
                        <th className="py-1 pr-3 font-medium">Sem resposta</th>
                        <th className="py-1 font-medium">Tempo médio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.byChannel.map((row) => (
                        <tr
                          key={row.channel}
                          className="border-t border-slate-100 text-slate-700"
                        >
                          <td className="py-1.5 pr-3">
                            {row.channel === "email" ? "Email" : "WhatsApp"}
                          </td>
                          <td className="py-1.5 pr-3">{row.total}</td>
                          <td className="py-1.5 pr-3 text-emerald-700">
                            {row.answered}
                          </td>
                          <td className="py-1.5 pr-3 text-red-600">
                            {row.unanswered}
                          </td>
                          <td className="py-1.5">
                            {formatMinutes(row.avgMinutes)}
                          </td>
                        </tr>
                      ))}
                      {metrics.byChannel.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-2 text-slate-400"
                          >
                            Sem dados no período.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </Card>

      <Card>
        <div className="space-y-3 border-b border-slate-100 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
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

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-500">
              Responsável
              <Select
                value={assigned}
                onChange={(event) => setAssigned(event.target.value)}
                className="mt-1 w-48"
              >
                <option value="">Todos</option>
                <option value="none">Sem responsável</option>
                {team.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-xs text-slate-500">
              De
              <Input
                type="date"
                value={listFrom}
                max={listTo || undefined}
                onChange={(event) => setListFrom(event.target.value)}
                className="mt-1 w-36"
              />
            </label>
            <label className="text-xs text-slate-500">
              Até
              <Input
                type="date"
                value={listTo}
                min={listFrom || undefined}
                onChange={(event) => setListTo(event.target.value)}
                className="mt-1 w-36"
              />
            </label>
            {(assigned || listFrom || listTo) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAssigned("");
                  setListFrom("");
                  setListTo("");
                }}
              >
                Limpar filtros
              </Button>
            )}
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
              const isOpen =
                item.status === "pending" ||
                item.status === "notified" ||
                item.status === "unanswered";
              const slaReminder = item.metadata?.slaReminder as
                | { error?: string | null }
                | undefined;
              const slaEscalated = item.metadata?.slaEscalated as
                | {
                    userName?: string | null;
                    noRecipient?: boolean;
                    error?: string | null;
                  }
                | undefined;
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
                              item.escalatedAt || item.status === "unanswered"
                                ? "mt-1 inline-flex items-start gap-1 text-xs text-red-600"
                                : "mt-1 inline-flex items-start gap-1 text-xs text-amber-700"
                            }
                          >
                            {item.escalatedAt || item.status === "unanswered" ? (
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

                      <details className="mt-2 text-xs text-slate-500">
                        <summary className="inline-flex cursor-pointer select-none items-center gap-1 font-medium text-slate-500 hover:text-slate-700">
                          <History className="h-3 w-3" /> Ver histórico
                        </summary>
                        <ol className="mt-2 space-y-2 border-l border-slate-200 pl-3">
                          <TimelineItem
                            at={item.createdAt}
                            label="Pedido de apoio criado"
                          />
                          {item.notifiedAt && (
                            <TimelineItem
                              at={item.notifiedAt}
                              label={`Equipa avisada por ${
                                item.channel === "email" ? "email" : "WhatsApp"
                              }`}
                            />
                          )}
                          {item.remindedAt && (
                            <TimelineItem
                              at={item.remindedAt}
                              label="Lembrete de SLA enviado"
                              error={slaReminder?.error}
                            />
                          )}
                          {item.escalatedAt && (
                            <TimelineItem
                              at={item.escalatedAt}
                              label={
                                slaEscalated?.noRecipient
                                  ? "SLA expirou sem segundo responsável"
                                  : `Segundo aviso${
                                      slaEscalated?.userName
                                        ? ` para ${slaEscalated.userName}`
                                        : ""
                                    }`
                              }
                              error={slaEscalated?.error}
                            />
                          )}
                          {item.metadata?.claimedAt && (
                            <TimelineItem
                              at={item.metadata.claimedAt}
                              label={`Assumido${
                                item.assignedName
                                  ? ` por ${item.assignedName}`
                                  : ""
                              }`}
                            />
                          )}
                          {item.answeredAt && (
                            <TimelineItem
                              at={item.answeredAt}
                              label="Respondido pela equipa"
                            />
                          )}
                          {item.metadata?.cancelledAt && (
                            <TimelineItem
                              at={item.metadata.cancelledAt}
                              label="Cancelado"
                            />
                          )}
                        </ol>
                      </details>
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

        {!loading && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
            <span>
              {items.length === 0
                ? `0 de ${total}`
                : `${page * PAGE_SIZE + 1}–${
                    page * PAGE_SIZE + items.length
                  } de ${total}`}
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={page === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
              >
                Anterior
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={(page + 1) * PAGE_SIZE >= total}
                onClick={() => setPage((current) => current + 1)}
              >
                Próxima
              </Button>
            </div>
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
    case "unanswered":
      return { label: "Sem resposta", tone: "red" };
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
  if (
    item.status !== "pending" &&
    item.status !== "notified" &&
    item.status !== "unanswered"
  ) {
    return null;
  }

  if (item.metadata?.slaPausedAt) {
    return item.assignedName
      ? `Assumido por ${item.assignedName} — lembretes do SLA em pausa.`
      : "Assumido — lembretes do SLA em pausa.";
  }

  if (item.status === "unanswered" || item.escalatedAt) {
    if (!item.escalatedAt) {
      return "Sem resposta — o SLA terminou sem resposta da equipa.";
    }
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

function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "green" | "red" | "amber";
}) {
  const color =
    tone === "green"
      ? "text-emerald-600"
      : tone === "red"
        ? "text-red-500"
        : tone === "amber"
          ? "text-amber-600"
          : "text-slate-900";
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className={`mt-1 text-xl font-semibold ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

function TimelineItem({
  at,
  label,
  error,
}: {
  at: string;
  label: string;
  error?: string | null;
}) {
  return (
    <li className="relative">
      <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-slate-300" />
      <p className="text-slate-600">{label}</p>
      <p className="text-[11px] text-slate-400">
        {formatDateTime(at)}
        {error ? ` · ${error}` : ""}
      </p>
    </li>
  );
}
