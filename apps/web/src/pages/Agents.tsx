import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  FlaskConical,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import type { Agent, KnowledgeBase, Playbook } from "../lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../components/ui";
import { ModeBadge } from "../components/StatusBadges";
import { formatDateTime } from "../lib/utils";

interface AgentVersion {
  id: string;
  version: number;
  notes: string | null;
  createdAt: string;
  snapshot: Record<string, any>;
}

interface AgentForm {
  id?: string;
  name: string;
  description: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  mode: string;
  status: string;
  isDefault: boolean;
  handoffRules: string;
  guardrails: string;
  persona: {
    tone: string;
    language: string;
    greeting: string;
    signature: string;
    restrictions: string;
  };
  knowledgeBaseIds: string[];
  playbookIds: string[];
}

const defaultForm: AgentForm = {
  name: "",
  description: "",
  model: "qwen2.5:1.5b-instruct",
  temperature: 0.3,
  maxTokens: 160,
  systemPrompt:
    "És um assistente de atendimento ao cliente. Responde em português de Moçambique, de forma clara e objetiva. Usa apenas a informação da base de conhecimento. Nunca inventes preços, prazos ou políticas; quando existirem nas fontes, usa-os.",
  mode: "approve",
  status: "active",
  isDefault: false,
  handoffRules:
    "Encaminha para humano quando o cliente pedir, estiver insatisfeito ou quando não tiveres informação suficiente.",
  guardrails:
    "Nunca inventes preços, prazos ou políticas. Não partilhes dados de outros clientes.",
  persona: {
    tone: "simpático e profissional",
    language: "pt-MZ",
    greeting: "Olá! Como posso ajudar?",
    signature: "",
    restrictions: "",
  },
  knowledgeBaseIds: [],
  playbookIds: [],
};

export default function Agents() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<AgentForm>(defaultForm);
  const [tab, setTab] = useState<"config" | "test">("config");
  const [saving, setSaving] = useState(false);
  const [testMessage, setTestMessage] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);
  const [historyAgent, setHistoryAgent] = useState<Agent | null>(null);
  const [versions, setVersions] = useState<AgentVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [rollingBack, setRollingBack] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [agentData, baseData, playbookData] = await Promise.all([
        api.get<Agent[]>("/agents"),
        api.get<KnowledgeBase[]>("/knowledge/bases"),
        api.get<Playbook[]>("/playbooks"),
      ]);
      setAgents(agentData);
      setBases(baseData);
      setPlaybooks(playbookData);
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

  const openCreate = () => {
    setForm(defaultForm);
    setTab("config");
    setTestResult(null);
    setModalOpen(true);
  };

  const openEdit = (agent: Agent) => {
    setForm({
      id: agent.id,
      name: agent.name,
      description: agent.description ?? "",
      model: agent.model,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      systemPrompt: agent.systemPrompt,
      mode: agent.mode,
      status: agent.status,
      isDefault: agent.isDefault,
      handoffRules: agent.handoffRules,
      guardrails: agent.guardrails,
      persona: {
        tone: agent.persona?.tone ?? "simpático e profissional",
        language: agent.persona?.language ?? "pt-MZ",
        greeting: agent.persona?.greeting ?? "Olá! Como posso ajudar?",
        signature: agent.persona?.signature ?? "",
        restrictions: agent.persona?.restrictions ?? "",
      },
      knowledgeBaseIds: agent.knowledgeBaseIds ?? [],
      playbookIds: agent.playbookIds ?? [],
    });
    setTab("config");
    setTestResult(null);
    setModalOpen(true);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: form.name,
        description: form.description || null,
        model: form.model,
        temperature: Number(form.temperature),
        maxTokens: Number(form.maxTokens),
        systemPrompt: form.systemPrompt,
        mode: form.mode,
        status: form.status,
        isDefault: form.isDefault,
        handoffRules: form.handoffRules,
        guardrails: form.guardrails,
        persona: form.persona,
        knowledgeBaseIds: form.knowledgeBaseIds,
        playbookIds: form.playbookIds,
      };
      if (form.id) {
        await api.patch(`/agents/${form.id}`, payload);
      } else {
        await api.post("/agents", payload);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (agent: Agent) => {
    if (!window.confirm(`Eliminar o agente ${agent.name}?`)) return;
    try {
      await api.delete(`/agents/${agent.id}`);
      setAgents((current) => current.filter((item) => item.id !== agent.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openHistory = async (agent: Agent) => {
    setHistoryAgent(agent);
    setHistoryLoading(true);
    setError("");
    try {
      const data = await api.get<AgentVersion[]>(`/agents/${agent.id}/versions`);
      setVersions(data);
    } catch (err) {
      setError((err as Error).message);
      setVersions([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const rollback = async (version: AgentVersion) => {
    if (!historyAgent) return;
    if (
      !window.confirm(
        `Restaurar a versão v${version.version}? A versão atual será guardada no histórico.`,
      )
    ) {
      return;
    }
    setRollingBack(version.id);
    setError("");
    try {
      await api.post(
        `/agents/${historyAgent.id}/versions/${version.id}/rollback`,
      );
      await load();
      const data = await api.get<AgentVersion[]>(
        `/agents/${historyAgent.id}/versions`,
      );
      setVersions(data);
      setHistoryAgent((current) =>
        current
          ? {
              ...current,
              version: current.version + 1,
            }
          : current,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRollingBack(null);
    }
  };

  const runTest = async () => {
    if (!form.id || !testMessage.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api.post<any>(`/agents/${form.id}/test`, {
        message: testMessage.trim(),
        history: [],
      });
      setTestResult(result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const toggleId = (key: "knowledgeBaseIds" | "playbookIds", id: string) => {
    setForm((current) => {
      const list = current[key];
      return {
        ...current,
        [key]: list.includes(id)
          ? list.filter((item) => item !== id)
          : [...list, id],
      };
    });
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Agentes IA"
        description="Configura personas, conhecimento e regras de cada agente."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> Novo agente
          </Button>
        }
      />

      {error && !modalOpen && <ErrorMessage>{error}</ErrorMessage>}

      {loading ? (
        <Loading />
      ) : agents.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Bot className="h-10 w-10" />}
            title="Sem agentes"
            description="Cria o primeiro agente para começar a responder automaticamente."
            action={<Button onClick={openCreate}>Criar agente</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {agents.map((agent) => (
            <Card key={agent.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-slate-900">{agent.name}</h3>
                    <p className="text-xs text-slate-500">
                      {agent.model} · v{agent.version}
                    </p>
                  </div>
                </div>
                {agent.isDefault && <Badge tone="purple">Padrão</Badge>}
              </div>

              <p className="mt-3 line-clamp-2 min-h-[40px] text-sm text-slate-500">
                {agent.description || "Sem descrição."}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <ModeBadge mode={agent.mode} />
                <Badge tone={agent.status === "active" ? "green" : "slate"}>
                  {agent.status === "active" ? "Ativo" : agent.status === "paused" ? "Pausado" : "Arquivado"}
                </Badge>
                <Badge tone="slate">
                  {agent.knowledgeBaseIds?.length ?? 0} bases
                </Badge>
                <Badge tone="slate">
                  {agent.playbookIds?.length ?? 0} playbooks
                </Badge>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                <span className="text-[11px] text-slate-400">
                  Atualizado {formatDateTime(agent.createdAt)}
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={() => void openHistory(agent)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    title="Histórico de versões"
                  >
                    <History className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openEdit(agent)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => void remove(agent)}
                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? `Editar ${form.name}` : "Novo agente"}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            {tab === "config" && (
              <Button onClick={() => void save()} disabled={saving || !form.name.trim()}>
                {saving && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
                Guardar agente
              </Button>
            )}
          </>
        }
      >
        <div className="mb-4 flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          <button
            onClick={() => setTab("config")}
            className={
              tab === "config"
                ? "flex-1 rounded-md bg-white px-3 py-1.5 font-medium shadow-sm"
                : "flex-1 rounded-md px-3 py-1.5 text-slate-500"
            }
          >
            Configuração
          </button>
          <button
            onClick={() => setTab("test")}
            className={
              tab === "test"
                ? "flex-1 rounded-md bg-white px-3 py-1.5 font-medium shadow-sm"
                : "flex-1 rounded-md px-3 py-1.5 text-slate-500"
            }
          >
            Testar agente
          </button>
        </div>

        {error && <div className="mb-4"><ErrorMessage>{error}</ErrorMessage></div>}

        {tab === "config" ? (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nome">
                <Input
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  placeholder="Assistente de Vendas"
                />
              </Field>
              <Field label="Modelo">
                <Input
                  value={form.model}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, model: event.target.value }))
                  }
                />
              </Field>
            </div>

            <Field label="Descrição">
              <Input
                value={form.description}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="Para que serve este agente?"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Modo">
                <Select
                  value={form.mode}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, mode: event.target.value }))
                  }
                >
                  <option value="auto">Automático</option>
                  <option value="approve">Aprovação humana</option>
                  <option value="suggest">Sugestão</option>
                </Select>
              </Field>
              <Field label="Estado">
                <Select
                  value={form.status}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, status: event.target.value }))
                  }
                >
                  <option value="active">Ativo</option>
                  <option value="paused">Pausado</option>
                  <option value="archived">Arquivado</option>
                </Select>
              </Field>
              <Field label="Temperatura">
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={form.temperature}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      temperature: Number(event.target.value),
                    }))
                  }
                />
              </Field>
            </div>

            <Field label="System prompt">
              <Textarea
                value={form.systemPrompt}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    systemPrompt: event.target.value,
                  }))
                }
                className="min-h-[140px]"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tom de voz">
                <Input
                  value={form.persona.tone}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      persona: { ...current.persona, tone: event.target.value },
                    }))
                  }
                />
              </Field>
              <Field label="Idioma">
                <Input
                  value={form.persona.language}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      persona: { ...current.persona, language: event.target.value },
                    }))
                  }
                />
              </Field>
              <Field label="Saudação">
                <Input
                  value={form.persona.greeting}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      persona: { ...current.persona, greeting: event.target.value },
                    }))
                  }
                />
              </Field>
              <Field label="Assinatura">
                <Input
                  value={form.persona.signature}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      persona: { ...current.persona, signature: event.target.value },
                    }))
                  }
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Regras de handoff">
                <Textarea
                  value={form.handoffRules}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      handoffRules: event.target.value,
                    }))
                  }
                />
              </Field>
              <Field label="Guardrails">
                <Textarea
                  value={form.guardrails}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      guardrails: event.target.value,
                    }))
                  }
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="label">Bases de conhecimento</p>
                <div className="max-h-40 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3">
                  {bases.length === 0 && (
                    <p className="text-xs text-slate-400">Sem bases criadas.</p>
                  )}
                  {bases.map((base) => (
                    <label
                      key={base.id}
                      className="flex items-center gap-2 text-sm text-slate-600"
                    >
                      <input
                        type="checkbox"
                        checked={form.knowledgeBaseIds.includes(base.id)}
                        onChange={() => toggleId("knowledgeBaseIds", base.id)}
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      {base.name}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <p className="label">Playbooks</p>
                <div className="max-h-40 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3">
                  {playbooks.length === 0 && (
                    <p className="text-xs text-slate-400">Sem playbooks criados.</p>
                  )}
                  {playbooks.map((playbook) => (
                    <label
                      key={playbook.id}
                      className="flex items-center gap-2 text-sm text-slate-600"
                    >
                      <input
                        type="checkbox"
                        checked={form.playbookIds.includes(playbook.id)}
                        onChange={() => toggleId("playbookIds", playbook.id)}
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      {playbook.name}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    isDefault: event.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-slate-300"
              />
              Usar como agente padrão da empresa
            </label>
          </div>
        ) : (
          <div className="space-y-4">
            {!form.id ? (
              <ErrorMessage>
                Guarda o agente primeiro para poder testá-lo.
              </ErrorMessage>
            ) : (
              <>
                <Field label="Mensagem de teste">
                  <Textarea
                    value={testMessage}
                    onChange={(event) => setTestMessage(event.target.value)}
                    placeholder="Ex: Qual é o preço do vosso serviço?"
                  />
                </Field>
                <Button
                  onClick={() => void runTest()}
                  disabled={testing || !testMessage.trim()}
                >
                  {testing ? (
                    <Spinner className="h-4 w-4 border-white/40 border-t-white" />
                  ) : (
                    <FlaskConical className="h-4 w-4" />
                  )}
                  Executar teste
                </Button>

                {testResult && (
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-brand-600" />
                      <span className="text-sm font-semibold text-slate-800">
                        Resposta gerada
                      </span>
                      <Badge tone="blue">
                        {Math.round((testResult.confidence ?? 0) * 100)}% confiança
                      </Badge>
                      {testResult.handoff && <Badge tone="yellow">handoff</Badge>}
                    </div>
                    <p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-slate-700">
                      {testResult.reply || "(vazio)"}
                    </p>
                    <div className="text-xs text-slate-500">
                      Modelo: {testResult.model} · {testResult.latencyMs}ms · fonte(s):{" "}
                      {(testResult.sources ?? [])
                        .map((source: any) => source.title)
                        .join(", ") || "—"}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!historyAgent}
        onClose={() => {
          setHistoryAgent(null);
          setVersions([]);
        }}
        title={`Histórico de ${historyAgent?.name ?? "agente"}`}
        size="lg"
        footer={
          <Button
            variant="secondary"
            onClick={() => {
              setHistoryAgent(null);
              setVersions([]);
            }}
          >
            Fechar
          </Button>
        }
      >
        <div className="space-y-4">
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <p className="text-sm text-slate-500">
            Versão atual: <strong>v{historyAgent?.version}</strong>. Restaurar
            uma versão antiga cria uma nova versão, sem perder o estado atual.
          </p>
          {historyLoading ? (
            <Loading />
          ) : versions.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
              Ainda não há versões anteriores. O histórico é criado quando
              guardas alterações ao agente.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {versions.map((version) => (
                <div
                  key={version.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3"
                >
                  <Badge tone="slate">v{version.version}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {version.notes || "Alteração da configuração"}
                    </p>
                    <p className="text-xs text-slate-400">
                      {formatDateTime(version.createdAt)} ·{" "}
                      {String(version.snapshot?.model ?? "modelo original")} ·{" "}
                      {String(version.snapshot?.mode ?? "modo original")}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={rollingBack !== null}
                    onClick={() => void rollback(version)}
                  >
                    {rollingBack === version.id ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    Restaurar
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
