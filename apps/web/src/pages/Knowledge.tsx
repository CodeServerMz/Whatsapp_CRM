import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  FileText,
  GraduationCap,
  HelpCircle,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  Agent,
  Faq,
  KnowledgeBase,
  KnowledgeDocument,
  LearningExample,
  LearningStats,
} from "../lib/types";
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
import { formatDate } from "../lib/utils";

type Tab = "bases" | "faqs" | "learning" | "search";

export default function Knowledge() {
  const [tab, setTab] = useState<Tab>("bases");
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [selectedBase, setSelectedBase] = useState<string>("");
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [pending, setPending] = useState<Faq[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);
  const [mining, setMining] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const [processingFaqId, setProcessingFaqId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [reindexingAll, setReindexingAll] = useState(false);
  const [deletingBase, setDeletingBase] = useState(false);

  const [baseModal, setBaseModal] = useState(false);
  const [baseForm, setBaseForm] = useState({ name: "", description: "" });

  const [docModal, setDocModal] = useState(false);
  const [docForm, setDocForm] = useState({ title: "", content: "" });
  const [savingDoc, setSavingDoc] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [faqModal, setFaqModal] = useState(false);
  const [faqForm, setFaqForm] = useState<{
    id?: string;
    question: string;
    answer: string;
    knowledgeBaseId: string;
  }>({ question: "", answer: "", knowledgeBaseId: "" });
  const [savingFaq, setSavingFaq] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<any[]>([]);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [examples, setExamples] = useState<LearningExample[]>([]);
  const [learningStats, setLearningStats] = useState<LearningStats | null>(null);
  const [loadingExamples, setLoadingExamples] = useState(false);
  const [exampleFilter, setExampleFilter] = useState<"active" | "inactive" | "all">(
    "active",
  );
  const [processingExampleId, setProcessingExampleId] = useState<string | null>(
    null,
  );
  const [exampleModal, setExampleModal] = useState(false);
  const [savingExample, setSavingExample] = useState(false);
  const [exampleForm, setExampleForm] = useState<{
    id?: string;
    agentId: string;
    input: string;
    idealOutput: string;
    isActive: boolean;
  }>({ agentId: "", input: "", idealOutput: "", isActive: true });

  const loadBases = useCallback(async () => {
    try {
      const [baseData, faqData] = await Promise.all([
        api.get<KnowledgeBase[]>("/knowledge/bases"),
        api.get<Faq[]>("/knowledge/faqs"),
      ]);
      setBases(baseData);
      setFaqs(faqData);
      setSelectedBase((current) => current || baseData[0]?.id || "");
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDocuments = useCallback(async (baseId: string) => {
    if (!baseId) {
      setDocuments([]);
      return;
    }
    setLoadingDocs(true);
    try {
      const data = await api.get<KnowledgeDocument[]>(
        `/knowledge/bases/${baseId}/documents`,
      );
      setDocuments(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    void loadBases();
  }, [loadBases]);

  useEffect(() => {
    void loadDocuments(selectedBase);
  }, [selectedBase, loadDocuments]);

  const loadPending = useCallback(async () => {
    setLoadingPending(true);
    try {
      const data = await api.get<Faq[]>("/knowledge/faqs?status=pending");
      setPending(data);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingPending(false);
    }
  }, []);

  const loadLearning = useCallback(async () => {
    setLoadingExamples(true);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (exampleFilter !== "all") {
        params.set("active", String(exampleFilter === "active"));
      }
      const [exampleData, statsData, agentData] = await Promise.all([
        api.get<{ items: LearningExample[]; total: number }>(
          `/learning/examples?${params.toString()}`,
        ),
        api.get<LearningStats>("/learning/stats"),
        api.get<Agent[]>("/agents"),
      ]);
      setExamples(exampleData.items);
      setLearningStats(statsData);
      setAgents(agentData);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingExamples(false);
    }
  }, [exampleFilter]);

  useEffect(() => {
    if (tab === "learning") {
      void loadPending();
      void loadLearning();
    }
  }, [tab, loadPending, loadLearning]);

  const createBase = async () => {
    try {
      await api.post("/knowledge/bases", {
        name: baseForm.name,
        description: baseForm.description || null,
      });
      setBaseModal(false);
      setBaseForm({ name: "", description: "" });
      await loadBases();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteBase = async () => {
    if (!selectedBase) return;
    const base = bases.find((item) => item.id === selectedBase);
    if (!window.confirm(`Eliminar a base "${base?.name ?? ""}" e todos os seus documentos?`)) {
      return;
    }
    setDeletingBase(true);
    setError("");
    setNotice("");
    try {
      await api.delete(`/knowledge/bases/${selectedBase}`);
      setSelectedBase("");
      setDocuments([]);
      await loadBases();
      setNotice("Base eliminada.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDeletingBase(false);
    }
  };

  const reindexAll = async () => {
    setReindexingAll(true);
    setError("");
    setNotice("");
    try {
      const result = await api.post<{
        enqueued: { documents: number; faqs: number; examples: number };
      }>("/knowledge/reindex");
      await loadBases();
      await loadDocuments(selectedBase);
      setNotice(
        `Reindexação enfileirada: ${result.enqueued.documents} documentos, ${result.enqueued.faqs} FAQs e ${result.enqueued.examples} exemplos.`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReindexingAll(false);
    }
  };

  const createDocument = async () => {
    if (!selectedBase) return;
    setSavingDoc(true);
    try {
      await api.post(`/knowledge/bases/${selectedBase}/documents`, {
        title: docForm.title,
        content: docForm.content,
        sourceType: "text",
      });
      setDocModal(false);
      setDocForm({ title: "", content: "" });
      await loadDocuments(selectedBase);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingDoc(false);
    }
  };

  const uploadFile = async (file: File) => {
    if (!selectedBase) return;
    setUploadingFile(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("file", file);
      await api.upload(`/knowledge/bases/${selectedBase}/upload`, form);
      await loadDocuments(selectedBase);
      setNotice(`"${file.name}" enviado e em processamento.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploadingFile(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const reindexDocument = async (document: KnowledgeDocument) => {
    try {
      await api.post(`/knowledge/documents/${document.id}/reindex`);
      await loadDocuments(selectedBase);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteDocument = async (document: KnowledgeDocument) => {
    if (!window.confirm(`Eliminar "${document.title}"?`)) return;
    try {
      await api.delete(`/knowledge/documents/${document.id}`);
      await loadDocuments(selectedBase);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openFaq = (faq?: Faq) => {
    setFaqForm(
      faq
        ? {
            id: faq.id,
            question: faq.question,
            answer: faq.answer,
            knowledgeBaseId: faq.knowledgeBaseId ?? "",
          }
        : { question: "", answer: "", knowledgeBaseId: selectedBase },
    );
    setFaqModal(true);
  };

  const saveFaq = async () => {
    setSavingFaq(true);
    try {
      const payload = {
        question: faqForm.question,
        answer: faqForm.answer,
        knowledgeBaseId: faqForm.knowledgeBaseId || null,
      };
      if (faqForm.id) {
        await api.patch(`/knowledge/faqs/${faqForm.id}`, payload);
      } else {
        await api.post("/knowledge/faqs", payload);
      }
      setFaqModal(false);
      await loadBases();
      await loadPending();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingFaq(false);
    }
  };

  const deleteFaq = async (faq: Faq) => {
    if (!window.confirm("Eliminar esta FAQ?")) return;
    try {
      await api.delete(`/knowledge/faqs/${faq.id}`);
      setFaqs((current) => current.filter((item) => item.id !== faq.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const learnFromHistory = async () => {
    setMining(true);
    setError("");
    setNotice("");
    try {
      const result = await api.post<{ maxPairs: number }>(
        "/knowledge/learn-from-history",
        {},
      );
      setNotice(
        `Extração iniciada (até ${result.maxPairs} pares). As sugestões aparecem aqui em alguns segundos.`,
      );
      // A extração corre no worker; dá-lhe tempo antes de recarregar.
      window.setTimeout(() => {
        void loadBases();
        void loadPending();
      }, 4000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setMining(false);
    }
  };

  const setSuggestionStatus = async (
    faq: Faq,
    status: "active" | "rejected",
  ) => {
    setProcessingFaqId(faq.id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/knowledge/faqs/${faq.id}`, { status });
      setPending((current) => current.filter((item) => item.id !== faq.id));
      if (status === "active") {
        await loadBases();
        setNotice("Sugestão aprovada e enviada para indexação.");
      } else {
        setNotice("Sugestão rejeitada.");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProcessingFaqId(null);
    }
  };

  const openExample = (example?: LearningExample) => {
    setExampleForm(
      example
        ? {
            id: example.id,
            agentId: example.agentId ?? "",
            input: example.input,
            idealOutput: example.idealOutput,
            isActive: example.isActive,
          }
        : { agentId: "", input: "", idealOutput: "", isActive: true },
    );
    setExampleModal(true);
  };

  const saveExample = async () => {
    if (!exampleForm.input.trim() || !exampleForm.idealOutput.trim()) return;
    setSavingExample(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        agentId: exampleForm.agentId || null,
        input: exampleForm.input.trim(),
        idealOutput: exampleForm.idealOutput.trim(),
        isActive: exampleForm.isActive,
      };
      if (exampleForm.id) {
        await api.patch(`/learning/examples/${exampleForm.id}`, payload);
        setNotice("Exemplo atualizado e reenviado para indexação.");
      } else {
        await api.post("/learning/examples", payload);
        setNotice("Exemplo criado e enviado para indexação.");
      }
      setExampleModal(false);
      await loadLearning();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingExample(false);
    }
  };

  const toggleExample = async (example: LearningExample) => {
    setProcessingExampleId(example.id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/learning/examples/${example.id}`, {
        isActive: !example.isActive,
      });
      setNotice(
        example.isActive
          ? "Exemplo desativado; a IA deixa de o usar."
          : "Exemplo reativado e enviado para indexação.",
      );
      await loadLearning();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProcessingExampleId(null);
    }
  };

  const reindexExample = async (example: LearningExample) => {
    setProcessingExampleId(example.id);
    setError("");
    setNotice("");
    try {
      await api.post(`/learning/examples/${example.id}/reindex`);
      setNotice("Reindexação enfileirada. O indicador atualiza em instantes.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProcessingExampleId(null);
    }
  };

  const deleteExample = async (example: LearningExample) => {
    if (!window.confirm("Eliminar este exemplo de aprendizagem?")) return;
    setProcessingExampleId(example.id);
    setError("");
    setNotice("");
    try {
      await api.delete(`/learning/examples/${example.id}`);
      setNotice("Exemplo eliminado.");
      await loadLearning();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProcessingExampleId(null);
    }
  };

  const approveAllSuggestions = async () => {
    if (pending.length === 0) return;
    setApprovingAll(true);
    setError("");
    setNotice("");
    try {
      const result = await api.post<{ updated: number }>(
        "/knowledge/faqs/bulk-status",
        { status: "active" },
      );
      setPending([]);
      await loadBases();
      setNotice(`${result.updated} sugestões aprovadas e enviadas para indexação.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setApprovingAll(false);
    }
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchResults([]);
    try {
      const result = await api.post<{ sources: any[] }>("/knowledge/search", {
        query: searchQuery,
        knowledgeBaseIds: selectedBase ? [selectedBase] : undefined,
      });
      setSearchResults(result.sources);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const statusTone = (status: string) =>
    status === "ready" ? "green" : status === "failed" ? "red" : "yellow";

  // As sugestões pendentes vivem no separador "Aprendido do histórico".
  const visibleFaqs = faqs.filter((faq) => faq.status !== "pending");

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Base de conhecimento"
        description="Documentos e FAQs usados pelo agente para responder com precisão."
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { key: "bases", label: "Documentos", icon: FileText },
            { key: "faqs", label: "FAQs", icon: HelpCircle },
            { key: "learning", label: "Aprendido do histórico", icon: GraduationCap },
            { key: "search", label: "Testar pesquisa", icon: Search },
          ] as { key: Tab; label: string; icon: any }[]
        ).map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={
              tab === item.key
                ? "inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white"
                : "inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-600 shadow-sm hover:bg-slate-50"
            }
          >
            <item.icon className="h-4 w-4" /> {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading />
      ) : tab === "bases" ? (
        <div className="grid gap-4 lg:grid-cols-4">
          <Card className="lg:col-span-1">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold">Bases</h2>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!selectedBase || deletingBase}
                  title="Eliminar base selecionada"
                  onClick={() => void deleteBase()}
                >
                  {deletingBase ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <Trash2 className="h-4 w-4 text-red-500" />
                  )}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setBaseModal(true)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="p-2">
              {bases.length === 0 && (
                <p className="p-3 text-xs text-slate-400">Cria a primeira base.</p>
              )}
              {bases.map((base) => (
                <button
                  key={base.id}
                  onClick={() => setSelectedBase(base.id)}
                  className={
                    selectedBase === base.id
                      ? "mb-1 w-full rounded-lg bg-brand-50 px-3 py-2 text-left text-sm font-medium text-brand-700"
                      : "mb-1 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-50"
                  }
                >
                  <span className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4" /> {base.name}
                  </span>
                  {base.description && (
                    <span className="mt-0.5 block truncate text-xs text-slate-400">
                      {base.description}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold">
                Documentos {selectedBase ? "" : "(seleciona uma base)"}
              </h2>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.md,.csv,.json,.log,.pdf,.docx"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadFile(file);
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={reindexingAll || bases.length === 0}
                  onClick={() => void reindexAll()}
                  title="Reindexar documentos, FAQs e exemplos de todas as bases"
                >
                  {reindexingAll ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  Reindexar tudo
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!selectedBase || uploadingFile}
                  onClick={() => fileRef.current?.click()}
                >
                  {uploadingFile ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Upload
                </Button>
                <Button
                  size="sm"
                  disabled={!selectedBase}
                  onClick={() => setDocModal(true)}
                >
                  <Plus className="h-4 w-4" /> Texto
                </Button>
              </div>
            </div>

            {loadingDocs ? (
              <Loading />
            ) : documents.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-8 w-8" />}
                title="Sem documentos"
                description="Adiciona texto ou envia ficheiros .txt, .md, .csv, .json, .pdf ou .docx."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {documents.map((document) => (
                  <div
                    key={document.id}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {document.title}
                      </p>
                      <p className="text-xs text-slate-400">
                        {document.sourceType} · {formatDate(document.createdAt)} ·{" "}
                        {document.content.length} caracteres
                      </p>
                      {document.error && (
                        <p className="text-xs text-red-500">{document.error}</p>
                      )}
                    </div>
                    <Badge tone={statusTone(document.status) as any}>
                      {document.status}
                    </Badge>
                    <button
                      onClick={() => void reindexDocument(document)}
                      className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      title="Reindexar"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => void deleteDocument(document)}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      title="Eliminar"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : tab === "faqs" ? (
        <Card>
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">Perguntas frequentes</h2>
            <Button size="sm" onClick={() => openFaq()}>
              <Plus className="h-4 w-4" /> Nova FAQ
            </Button>
          </div>
          {visibleFaqs.length === 0 ? (
            <EmptyState
              icon={<HelpCircle className="h-8 w-8" />}
              title="Sem FAQs"
              description="Respostas rápidas e precisas para perguntas comuns."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleFaqs.map((faq) => (
                <div key={faq.id} className="flex items-start gap-3 px-4 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-800">
                      {faq.question}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-500">
                      {faq.answer}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Badge
                        tone={
                          faq.status === "active"
                            ? "green"
                            : faq.status === "pending"
                              ? "yellow"
                              : "slate"
                        }
                      >
                        {faq.status === "active"
                          ? "Ativa"
                          : faq.status === "pending"
                            ? "Pendente"
                            : "Rejeitada"}
                      </Badge>
                      {faq.knowledgeBaseId && (
                        <Badge tone="blue">
                          {bases.find((b) => b.id === faq.knowledgeBaseId)?.name ??
                            "Base"}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => openFaq(faq)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <FileText className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => void deleteFaq(faq)}
                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : tab === "learning" ? (
        <>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Aprendido do histórico</h2>
              <p className="text-xs text-slate-400">
                Pares pergunta/resposta extraídos das conversas antigas. Só as
                sugestões aprovadas são usadas pela IA.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingPending}
                onClick={() => void loadPending()}
              >
                {loadingPending ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Atualizar
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending.length === 0 || approvingAll}
                onClick={() => void approveAllSuggestions()}
              >
                {approvingAll ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Aprovar todas
              </Button>
              <Button size="sm" disabled={mining} onClick={() => void learnFromHistory()}>
                {mining ? (
                  <Spinner className="h-4 w-4 border-white/40 border-t-white" />
                ) : (
                  <GraduationCap className="h-4 w-4" />
                )}
                Aprender do histórico
              </Button>
            </div>
          </div>
          {loadingPending ? (
            <Loading />
          ) : pending.length === 0 ? (
            <EmptyState
              icon={<GraduationCap className="h-8 w-8" />}
              title="Sem sugestões pendentes"
              description="Carrega em «Aprender do histórico» para extrair pares das conversas já importadas."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {pending.map((faq) => (
                <div key={faq.id} className="flex items-start gap-3 px-4 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-800">
                      {faq.question}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-500">
                      {faq.answer}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Badge tone="yellow">Pendente</Badge>
                      <Badge tone="blue">
                        {bases.find((b) => b.id === faq.knowledgeBaseId)?.name ??
                          "Base"}
                      </Badge>
                      <span className="text-xs text-slate-400">
                        {formatDate(faq.createdAt)}
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={processingFaqId === faq.id}
                    title="Editar antes de aprovar"
                    onClick={() => openFaq(faq)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={processingFaqId === faq.id}
                    title="Aprovar"
                    onClick={() => void setSuggestionStatus(faq, "active")}
                  >
                    {processingFaqId === faq.id ? (
                      <Spinner className="h-4 w-4" />
                    ) : (
                      <Check className="h-4 w-4 text-emerald-600" />
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={processingFaqId === faq.id}
                    title="Rejeitar"
                    onClick={() => void setSuggestionStatus(faq, "rejected")}
                  >
                    <X className="h-4 w-4 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Base de aprendizagem da IA</h2>
              <p className="text-xs text-slate-400">
                Exemplos pergunta/resposta usados como referência. Só os ativos e
                indexados entram no contexto da IA.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {learningStats && (
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="green">{learningStats.active} ativos</Badge>
                  <Badge tone="slate">{learningStats.inactive} inativos</Badge>
                  <Badge tone={learningStats.pending > 0 ? "yellow" : "blue"}>
                    {learningStats.pending} por indexar
                  </Badge>
                </div>
              )}
              <Select
                value={exampleFilter}
                onChange={(event) =>
                  setExampleFilter(
                    event.target.value as "active" | "inactive" | "all",
                  )
                }
                className="h-8 w-28 py-0 text-xs"
              >
                <option value="active">Ativos</option>
                <option value="inactive">Inativos</option>
                <option value="all">Todos</option>
              </Select>
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingExamples}
                onClick={() => void loadLearning()}
              >
                {loadingExamples ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Atualizar
              </Button>
              <Button size="sm" onClick={() => openExample()}>
                <Plus className="h-4 w-4" /> Novo exemplo
              </Button>
            </div>
          </div>

          {learningStats && (
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2 text-[11px] text-slate-500">
              <span className="font-medium text-slate-600">Origem:</span>
              <span>Feedback {learningStats.feedback}</span>
              <span>Escalações {learningStats.escalation}</span>
              <span>Histórico {learningStats.history}</span>
              <span>Manual {learningStats.manual}</span>
              <span className="ml-auto">
                {learningStats.indexed}/{learningStats.total} indexados
              </span>
            </div>
          )}

          {loadingExamples ? (
            <Loading />
          ) : examples.length === 0 ? (
            <EmptyState
              icon={<GraduationCap className="h-8 w-8" />}
              title="Sem exemplos de aprendizagem"
              description="Cria um exemplo manual, promove feedback positivo ou aprende a partir do histórico."
              action={
                <Button size="sm" onClick={() => openExample()}>
                  <Plus className="h-4 w-4" /> Criar exemplo
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {examples.map((example) => (
                <div key={example.id} className="flex items-start gap-3 px-4 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={example.isActive ? "green" : "slate"}>
                        {example.isActive ? "Ativo" : "Inativo"}
                      </Badge>
                      <Badge tone="blue">
                        {example.agentName ?? "Todos os agentes"}
                      </Badge>
                      <Badge tone="purple">{sourceLabel(example.source)}</Badge>
                      {example.isActive && !example.hasEmbedding && (
                        <Badge tone="yellow">Por indexar</Badge>
                      )}
                    </div>
                    <p className="mt-2 text-sm font-medium text-slate-800">
                      {example.input}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-500">
                      {example.idealOutput}
                    </p>
                    <p className="mt-1 text-[10px] uppercase tracking-wide text-slate-400">
                      {formatDate(example.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Editar"
                      onClick={() => openExample(example)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title={example.isActive ? "Desativar" : "Ativar"}
                      disabled={processingExampleId === example.id}
                      onClick={() => void toggleExample(example)}
                    >
                      {example.isActive ? (
                        <PowerOff className="h-4 w-4 text-amber-600" />
                      ) : (
                        <Power className="h-4 w-4 text-emerald-600" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Reindexar"
                      disabled={processingExampleId === example.id}
                      onClick={() => void reindexExample(example)}
                    >
                      {processingExampleId === example.id ? (
                        <Spinner className="h-4 w-4" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Eliminar"
                      disabled={processingExampleId === example.id}
                      onClick={() => void deleteExample(example)}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Modal
          open={exampleModal}
          onClose={() => setExampleModal(false)}
          title={exampleForm.id ? "Editar exemplo" : "Novo exemplo"}
          description="Um bom exemplo mostra à IA o tom, o nível de detalhe e o formato da resposta."
          size="lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setExampleModal(false)}>
                Cancelar
              </Button>
              <Button
                onClick={() => void saveExample()}
                disabled={
                  savingExample ||
                  !exampleForm.input.trim() ||
                  !exampleForm.idealOutput.trim()
                }
              >
                {savingExample ? <Spinner className="h-4 w-4" /> : null}
                {exampleForm.id ? "Guardar" : "Criar exemplo"}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field
              label="Agente"
              hint="Sem agente, o exemplo aplica-se a todos os agentes do tenant."
            >
              <Select
                value={exampleForm.agentId}
                onChange={(event) =>
                  setExampleForm((current) => ({
                    ...current,
                    agentId: event.target.value,
                  }))
                }
              >
                <option value="">Todos os agentes</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Pergunta do cliente">
              <Textarea
                rows={3}
                value={exampleForm.input}
                onChange={(event) =>
                  setExampleForm((current) => ({
                    ...current,
                    input: event.target.value,
                  }))
                }
                placeholder="Ex.: Quanto custa o plano anual?"
              />
            </Field>
            <Field label="Resposta ideal">
              <Textarea
                rows={6}
                value={exampleForm.idealOutput}
                onChange={(event) =>
                  setExampleForm((current) => ({
                    ...current,
                    idealOutput: event.target.value,
                  }))
                }
                placeholder="Resposta clara, correta e no tom da marca."
              />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300"
                checked={exampleForm.isActive}
                onChange={(event) =>
                  setExampleForm((current) => ({
                    ...current,
                    isActive: event.target.checked,
                  }))
                }
              />
              Exemplo ativo (usado pela IA)
            </label>
          </div>
        </Modal>
        </>
      ) : (
        <Card className="p-4">
          <div className="flex gap-2">
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
              placeholder="Escreve uma pergunta para testar a pesquisa RAG..."
            />
            <Button onClick={() => void runSearch()} disabled={searching}>
              {searching ? (
                <Spinner className="h-4 w-4 border-white/40 border-t-white" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Procurar
            </Button>
          </div>
          <div className="mt-4 space-y-3">
            {searchResults.length === 0 && searchQuery && !searching && (
              <p className="text-sm text-slate-400">Sem resultados.</p>
            )}
            {searchResults.map((source, index) => (
              <div
                key={`${source.id}-${index}`}
                className="rounded-lg border border-slate-200 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-800">
                    {source.title}
                  </p>
                  <Badge tone="blue">
                    {Math.round((source.score ?? 0) * 100)}% match
                  </Badge>
                </div>
                <p className="mt-1 line-clamp-3 text-xs text-slate-500">
                  {source.content}
                </p>
                <p className="mt-1 text-[10px] uppercase tracking-wide text-slate-400">
                  {source.kind}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={baseModal}
        onClose={() => setBaseModal(false)}
        title="Nova base de conhecimento"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBaseModal(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void createBase()} disabled={!baseForm.name.trim()}>
              Criar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nome">
            <Input
              value={baseForm.name}
              onChange={(event) =>
                setBaseForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder="Produtos e preços"
            />
          </Field>
          <Field label="Descrição">
            <Input
              value={baseForm.description}
              onChange={(event) =>
                setBaseForm((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={docModal}
        onClose={() => setDocModal(false)}
        title="Adicionar documento de texto"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDocModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void createDocument()}
              disabled={savingDoc || !docForm.title.trim() || !docForm.content.trim()}
            >
              {savingDoc && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Adicionar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Título">
            <Input
              value={docForm.title}
              onChange={(event) =>
                setDocForm((current) => ({ ...current, title: event.target.value }))
              }
              placeholder="Tabela de preços 2026"
            />
          </Field>
          <Field label="Conteúdo" hint="Será dividido em chunks e indexado com embeddings.">
            <Textarea
              value={docForm.content}
              onChange={(event) =>
                setDocForm((current) => ({ ...current, content: event.target.value }))
              }
              className="min-h-[240px] font-mono text-xs"
              placeholder="Escreve ou cola o conteúdo..."
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={faqModal}
        onClose={() => setFaqModal(false)}
        title={faqForm.id ? "Editar FAQ" : "Nova FAQ"}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFaqModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void saveFaq()}
              disabled={savingFaq || !faqForm.question.trim() || !faqForm.answer.trim()}
            >
              {savingFaq && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Pergunta">
            <Input
              value={faqForm.question}
              onChange={(event) =>
                setFaqForm((current) => ({
                  ...current,
                  question: event.target.value,
                }))
              }
            />
          </Field>
          <Field label="Resposta">
            <Textarea
              value={faqForm.answer}
              onChange={(event) =>
                setFaqForm((current) => ({ ...current, answer: event.target.value }))
              }
              className="min-h-[120px]"
            />
          </Field>
          <Field label="Base (opcional)">
            <Select
              value={faqForm.knowledgeBaseId}
              onChange={(event) =>
                setFaqForm((current) => ({
                  ...current,
                  knowledgeBaseId: event.target.value,
                }))
              }
            >
              <option value="">Sem base</option>
              {bases.map((base) => (
                <option key={base.id} value={base.id}>
                  {base.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function sourceLabel(source: string): string {
  switch (source) {
    case "feedback":
      return "Feedback";
    case "escalation":
      return "Escalação";
    case "history":
      return "Histórico";
    case "manual":
      return "Manual";
    default:
      return source;
  }
}
