import { useCallback, useEffect, useState } from "react";
import { ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { Playbook, PlaybookStep } from "../lib/types";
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

interface PlaybookForm {
  id?: string;
  name: string;
  description: string;
  status: string;
  triggerType: string;
  triggerValue: string;
  steps: PlaybookStep[];
}

const defaultForm: PlaybookForm = {
  name: "",
  description: "",
  status: "draft",
  triggerType: "keyword",
  triggerValue: "",
  steps: [],
};

function newStep(): PlaybookStep {
  return {
    id:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    type: "message",
    prompt: "",
    options: [],
  };
}

export default function Playbooks() {
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<PlaybookForm>(defaultForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get<Playbook[]>("/playbooks");
      setPlaybooks(data);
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
    setForm({ ...defaultForm, steps: [newStep()] });
    setModalOpen(true);
  };

  const openEdit = (playbook: Playbook) => {
    setForm({
      id: playbook.id,
      name: playbook.name,
      description: playbook.description ?? "",
      status: playbook.status,
      triggerType: playbook.triggerType,
      triggerValue: playbook.triggerValue,
      steps: playbook.definition?.steps ?? [],
    });
    setModalOpen(true);
  };

  const updateStep = (id: string, patch: Partial<PlaybookStep>) => {
    setForm((current) => ({
      ...current,
      steps: current.steps.map((step) =>
        step.id === id ? { ...step, ...patch } : step,
      ),
    }));
  };

  const removeStep = (id: string) => {
    setForm((current) => ({
      ...current,
      steps: current.steps.filter((step) => step.id !== id),
    }));
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = {
        name: form.name,
        description: form.description || null,
        status: form.status,
        triggerType: form.triggerType,
        triggerValue: form.triggerValue,
        definition: { steps: form.steps },
      };
      if (form.id) {
        await api.patch(`/playbooks/${form.id}`, payload);
      } else {
        await api.post("/playbooks", payload);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (playbook: Playbook) => {
    if (!window.confirm(`Eliminar o playbook ${playbook.name}?`)) return;
    try {
      await api.delete(`/playbooks/${playbook.id}`);
      setPlaybooks((current) => current.filter((item) => item.id !== playbook.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Playbooks"
        description="Fluxos guiados que orientam o agente em conversas específicas."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> Novo playbook
          </Button>
        }
      />

      {error && !modalOpen && <ErrorMessage>{error}</ErrorMessage>}

      {loading ? (
        <Loading />
      ) : playbooks.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ListChecks className="h-10 w-10" />}
            title="Sem playbooks"
            description="Cria fluxos para qualificação de leads, suporte ou recolha de dados."
            action={<Button onClick={openCreate}>Criar playbook</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {playbooks.map((playbook) => (
            <Card key={playbook.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                    <ListChecks className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-slate-900">{playbook.name}</h3>
                    <p className="text-xs text-slate-500">
                      {playbook.definition?.steps?.length ?? 0} passos
                    </p>
                  </div>
                </div>
                <Badge
                  tone={
                    playbook.status === "active"
                      ? "green"
                      : playbook.status === "paused"
                        ? "yellow"
                        : "slate"
                  }
                >
                  {playbook.status}
                </Badge>
              </div>

              <p className="mt-3 line-clamp-2 min-h-[40px] text-sm text-slate-500">
                {playbook.description || "Sem descrição."}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <Badge tone="blue">{playbook.triggerType}</Badge>
                {playbook.triggerValue && (
                  <Badge tone="slate">{playbook.triggerValue}</Badge>
                )}
              </div>

              <div className="mt-4 flex justify-end gap-1 border-t border-slate-100 pt-3">
                <button
                  onClick={() => openEdit(playbook)}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  onClick={() => void remove(playbook)}
                  className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? `Editar ${form.name}` : "Novo playbook"}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void save()} disabled={saving || !form.name.trim()}>
              {saving && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error && <ErrorMessage>{error}</ErrorMessage>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome">
              <Input
                value={form.name}
                onChange={(event) =>
                  setForm((current) => ({ ...current, name: event.target.value }))
                }
                placeholder="Qualificação de lead"
              />
            </Field>
            <Field label="Estado">
              <Select
                value={form.status}
                onChange={(event) =>
                  setForm((current) => ({ ...current, status: event.target.value }))
                }
              >
                <option value="draft">Rascunho</option>
                <option value="active">Ativo</option>
                <option value="paused">Pausado</option>
              </Select>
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
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo de gatilho">
              <Select
                value={form.triggerType}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    triggerType: event.target.value,
                  }))
                }
              >
                <option value="keyword">Palavras-chave</option>
                <option value="intent">Intenção</option>
                <option value="manual">Manual</option>
              </Select>
            </Field>
            <Field
              label="Palavras-chave"
              hint="Separadas por vírgulas. Vazio = sempre ativo."
            >
              <Input
                value={form.triggerValue}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    triggerValue: event.target.value,
                  }))
                }
                placeholder="preço, orçamento, comprar"
              />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="label mb-0">Passos</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    steps: [...current.steps, newStep()],
                  }))
                }
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar passo
              </Button>
            </div>

            <div className="space-y-3">
              {form.steps.length === 0 && (
                <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400">
                  Sem passos. Adiciona o primeiro.
                </p>
              )}
              {form.steps.map((step, index) => (
                <div
                  key={step.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                      {index + 1}
                    </span>
                    <Select
                      value={step.type}
                      onChange={(event) =>
                        updateStep(step.id, { type: event.target.value })
                      }
                      className="max-w-[180px] bg-white"
                    >
                      <option value="message">Mensagem</option>
                      <option value="question">Pergunta</option>
                      <option value="collect">Recolher dado</option>
                      <option value="handoff">Encaminhar humano</option>
                      <option value="end">Terminar</option>
                    </Select>
                    <button
                      onClick={() => removeStep(step.id)}
                      className="ml-auto rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <Textarea
                    value={step.prompt}
                    onChange={(event) =>
                      updateStep(step.id, { prompt: event.target.value })
                    }
                    placeholder="Instrução ou texto do passo..."
                    className="min-h-[60px] bg-white"
                  />
                  {step.type === "collect" && (
                    <Input
                      value={step.field ?? ""}
                      onChange={(event) =>
                        updateStep(step.id, { field: event.target.value })
                      }
                      placeholder="Campo a guardar (ex: nome, email)"
                      className="mt-2 bg-white"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
