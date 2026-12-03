import { useCallback, useEffect, useState } from "react";
import { GraduationCap, ThumbsDown, ThumbsUp } from "lucide-react";
import { api } from "../lib/api";
import type { FeedbackItem, KnowledgeBase } from "../lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Loading,
  Modal,
  PageHeader,
  Select,
  Spinner,
} from "../components/ui";
import { formatDateTime, percent } from "../lib/utils";

export default function Feedback() {
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [stats, setStats] = useState<{
    good: number;
    bad: number;
    total: number;
    score: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [target, setTarget] = useState<FeedbackItem | null>(null);
  const [learningExample, setLearningExample] = useState(true);
  const [faq, setFaq] = useState(false);
  const [baseId, setBaseId] = useState("");
  const [promoting, setPromoting] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (filter) params.set("rating", filter);
      const [feedbackData, statsData, baseData] = await Promise.all([
        api.get<FeedbackItem[]>(`/feedback?${params.toString()}`),
        api.get<{ good: number; bad: number; total: number; score: number }>(
          "/feedback/stats",
        ),
        api.get<KnowledgeBase[]>("/knowledge/bases"),
      ]);
      setItems(feedbackData);
      setStats(statsData);
      setBases(baseData);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPromote = (item: FeedbackItem) => {
    setTarget(item);
    setLearningExample(true);
    setFaq(false);
    setBaseId("");
  };

  const promote = async () => {
    if (!target) return;
    setPromoting(true);
    try {
      await api.post(`/feedback/${target.id}/promote`, {
        learningExample,
        faq,
        knowledgeBaseId: baseId || null,
      });
      setTarget(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPromoting(false);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Aprendizagem"
        description="Feedback humano que se transforma em exemplos e FAQs para o agente."
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Feedback total
          </p>
          <p className="mt-2 text-2xl font-semibold">{stats?.total ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Satisfação
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-600">
            {stats ? percent(stats.score) : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Bons / maus
          </p>
          <p className="mt-2 text-2xl font-semibold">
            <span className="text-emerald-600">{stats?.good ?? 0}</span>
            <span className="mx-1 text-slate-300">/</span>
            <span className="text-red-500">{stats?.bad ?? 0}</span>
          </p>
        </Card>
      </div>

      <div className="flex gap-2">
        {[
          { key: "", label: "Todos" },
          { key: "good", label: "Bons" },
          { key: "bad", label: "Maus" },
        ].map((item) => (
          <button
            key={item.key}
            onClick={() => setFilter(item.key)}
            className={
              filter === item.key
                ? "rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white"
                : "rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-sm"
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<GraduationCap className="h-10 w-10" />}
            title="Sem feedback ainda"
            description="Na caixa de conversas, avalia as respostas do bot com 👍 ou 👎 para o ensinar."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card key={item.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone={item.rating === "good" ? "green" : "red"}>
                    {item.rating === "good" ? (
                      <>
                        <ThumbsUp className="h-3 w-3" /> Boa
                      </>
                    ) : (
                      <>
                        <ThumbsDown className="h-3 w-3" /> Má
                      </>
                    )}
                  </Badge>
                  {item.appliedToLearning && (
                    <Badge tone="purple">Aplicado ao treino</Badge>
                  )}
                  <span className="text-xs text-slate-400">
                    {formatDateTime(item.createdAt)}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openPromote(item)}
                  disabled={!item.correctedResponse}
                  title={
                    item.correctedResponse
                      ? "Promover para aprendizagem"
                      : "Sem resposta corrigida"
                  }
                >
                  <GraduationCap className="h-4 w-4" /> Ensinar
                </Button>
              </div>

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Resposta original
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">
                    {item.originalResponse}
                  </p>
                </div>
                <div className="rounded-lg bg-emerald-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-500">
                    Resposta corrigida
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                    {item.correctedResponse || "—"}
                  </p>
                </div>
              </div>

              {item.notes && (
                <p className="mt-2 text-xs text-slate-500">Notas: {item.notes}</p>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title="Promover feedback"
        description="Transforma a correção num exemplo de aprendizagem e/ou FAQ."
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void promote()}
              disabled={promoting || (!learningExample && !faq)}
            >
              {promoting && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Promover
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Resposta ideal
            </p>
            <p className="mt-1 whitespace-pre-wrap">{target?.correctedResponse}</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={learningExample}
              onChange={(event) => setLearningExample(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Criar exemplo de aprendizagem (RAG few-shot)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={faq}
              onChange={(event) => setFaq(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Criar FAQ
          </label>
          {faq && (
            <div>
              <label className="label">Base de conhecimento</label>
              <Select value={baseId} onChange={(event) => setBaseId(event.target.value)}>
                <option value="">Sem base</option>
                {bases.map((base) => (
                  <option key={base.id} value={base.id}>
                    {base.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
