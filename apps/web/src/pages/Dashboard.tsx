import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  LifeBuoy,
  MessageSquare,
  ThumbsUp,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  AnalyticsOverview,
  ConversationListItem,
  EscalationMetrics,
  Paginated,
} from "../lib/types";
import {
  Card,
  Loading,
  PageHeader,
  EmptyState,
} from "../components/ui";
import { ConversationStatus } from "../components/StatusBadges";
import { duration, formatMinutes, percent, relativeTime } from "../lib/utils";
import { contactName } from "../lib/utils";
import { useEventStream } from "../hooks/useEventStream";
import { useAuth } from "../contexts/AuthContext";

function Stat({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  hint?: string;
  tone?: "red" | "amber" | "green";
}) {
  const valueColor =
    tone === "red"
      ? "text-red-600"
      : tone === "amber"
        ? "text-amber-600"
        : tone === "green"
          ? "text-emerald-600"
          : "text-slate-900";
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {label}
        </p>
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          {icon}
        </div>
      </div>
      <p className={`mt-3 text-2xl font-semibold ${valueColor}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </Card>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [series, setSeries] = useState<
    { day: string; inbound: number; outbound: number }[]
  >([]);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [escalations, setEscalations] = useState<EscalationMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [overviewData, seriesData, conversationData, escalationData] =
        await Promise.all([
          api.get<AnalyticsOverview>("/analytics/overview"),
          api.get<{ items: { day: string; inbound: number; outbound: number }[] }>(
            "/analytics/timeseries",
          ),
          api.get<Paginated<ConversationListItem>>("/conversations?limit=8"),
          api.get<EscalationMetrics>("/escalations/metrics"),
        ]);
      setOverview(overviewData);
      setSeries(seriesData.items);
      setConversations(conversationData.items);
      setEscalations(escalationData);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEventStream(
    {
      "message.created": () => void load(),
      "conversation.updated": () => void load(),
      "escalation.updated": () => void load(),
      "handoff.required": () => void load(),
    },
    true,
  );

  if (loading) return <Loading />;

  const maxSeries = Math.max(
    1,
    ...series.map((item) => Math.max(item.inbound, item.outbound)),
  );

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <PageHeader
        title={`Olá, ${user?.name?.split(" ")[0] ?? "equipa"}`}
        description="Visão geral do atendimento da tua empresa."
        actions={
          <Link
            to="/inbox"
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            Abrir conversas <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          icon={<MessageSquare className="h-4 w-4" />}
          label="Conversas"
          value={overview?.conversations.total ?? 0}
          hint={`${overview?.conversations.open ?? 0} abertas · ${overview?.conversations.pending ?? 0} aguardam humano`}
        />
        <Stat
          icon={<Bot className="h-4 w-4" />}
          label="Mensagens do bot"
          value={overview?.messages.bot ?? 0}
          hint={`${overview?.messages.inbound ?? 0} recebidas · ${overview?.messages.outbound ?? 0} enviadas`}
        />
        <Stat
          icon={<ThumbsUp className="h-4 w-4" />}
          label="Satisfação"
          value={overview ? percent(overview.feedback.score) : "—"}
          hint={`${overview?.feedback.good ?? 0} boas · ${overview?.feedback.bad ?? 0} más`}
        />
        <Stat
          icon={<Clock className="h-4 w-4" />}
          label="Resposta média"
          value={duration(overview?.avgResponseSeconds ?? 0)}
          hint={`${percent(overview?.handoffRate ?? 0)} precisaram de humano`}
        />
      </div>

      {escalations && escalations.totals.unanswered > 0 && (
        <Link
          to="/escalations?status=unanswered"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100"
        >
          <TriangleAlert className="h-4 w-4 shrink-0" />
          <span>
            {escalations.totals.unanswered} pedido(s) de apoio sem resposta. A
            equipa deve intervir.
          </span>
          <ArrowRight className="ml-auto h-4 w-4" />
        </Link>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Escalações</h2>
          <Link to="/escalations" className="text-xs font-medium text-brand-600">
            Gerir escalações
          </Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            icon={<LifeBuoy className="h-4 w-4" />}
            label="Em aberto"
            value={escalations?.totals.open ?? 0}
            hint={`${escalations?.totals.total ?? 0} nos últimos 30 dias`}
          />
          <Stat
            icon={<TriangleAlert className="h-4 w-4" />}
            label="Sem resposta"
            value={escalations?.totals.unanswered ?? 0}
            tone={
              (escalations?.totals.unanswered ?? 0) > 0 ? "red" : "green"
            }
            hint="SLA terminou sem resposta da equipa"
          />
          <Stat
            icon={<Clock className="h-4 w-4" />}
            label="Tempo médio"
            value={formatMinutes(escalations?.response.avgMinutes)}
            hint={`${escalations?.response.answered ?? 0} respondidas`}
          />
          <Stat
            icon={<CheckCircle2 className="h-4 w-4" />}
            label="Dentro do SLA"
            value={
              escalations?.response.withinSlaPct === null ||
              escalations?.response.withinSlaPct === undefined
                ? "—"
                : `${escalations.response.withinSlaPct}%`
            }
            tone={
              escalations?.response.withinSlaPct === null ||
              escalations?.response.withinSlaPct === undefined
                ? undefined
                : escalations.response.withinSlaPct >= 80
                  ? "green"
                  : escalations.response.withinSlaPct >= 50
                    ? "amber"
                    : "red"
            }
            hint={`${escalations?.response.withinSla ?? 0}/${
              escalations?.response.answered ?? 0
            } em ${escalations?.slaMinutes ?? 30} min`}
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Mensagens nos últimos 14 dias
              </h2>
              <p className="text-xs text-slate-500">
                Recebidas vs enviadas por dia.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-brand-500" /> Recebidas
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-sky-400" /> Enviadas
              </span>
            </div>
          </div>

          {series.length === 0 ? (
            <EmptyState title="Sem dados ainda" description="As mensagens aparecerão aqui." />
          ) : (
            <div className="mt-6 flex h-48 items-end gap-2">
              {series.map((item) => (
                <div key={item.day} className="group flex flex-1 flex-col items-center gap-1">
                  <div className="flex h-40 w-full items-end justify-center gap-0.5">
                    <div
                      className="w-1/2 rounded-t bg-brand-500/80 transition group-hover:bg-brand-600"
                      style={{ height: `${(item.inbound / maxSeries) * 100}%` }}
                      title={`${item.inbound} recebidas`}
                    />
                    <div
                      className="w-1/2 rounded-t bg-sky-400/80 transition group-hover:bg-sky-500"
                      style={{ height: `${(item.outbound / maxSeries) * 100}%` }}
                      title={`${item.outbound} enviadas`}
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {item.day.slice(8)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Conversas recentes
            </h2>
            <Link to="/inbox" className="text-xs font-medium text-brand-600">
              Ver todas
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {conversations.length === 0 && (
              <EmptyState
                icon={<MessageSquare className="h-8 w-8" />}
                title="Sem conversas"
                description="Liga o WhatsApp nas definições para começar."
              />
            )}
            {conversations.map((conversation) => (
              <Link
                key={conversation.id}
                to={`/inbox?c=${conversation.id}`}
                className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                  <UserRound className="h-4 w-4" />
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
                  <p className="truncate text-xs text-slate-500">
                    {conversation.lastMessagePreview ?? "Sem mensagens"}
                  </p>
                </div>
                <ConversationStatus status={conversation.status} />
              </Link>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
