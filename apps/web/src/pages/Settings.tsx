import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Copy,
  History,
  LogOut,
  Pencil,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Smartphone,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  Tenant,
  TenantUser,
  WhatsappSession,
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
} from "../components/ui";
import { SessionStatus } from "../components/StatusBadges";
import { useAuth } from "../contexts/AuthContext";
import { formatDateTime } from "../lib/utils";

type Tab = "whatsapp" | "team" | "company";

export default function Settings() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("whatsapp");
  const [sessions, setSessions] = useState<WhatsappSession[]>([]);
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [sessionModal, setSessionModal] = useState(false);
  const [sessionForm, setSessionForm] = useState({
    label: "WhatsApp Principal",
    isDefault: true,
    syncHistory: true,
    fullSync: false,
  });
  const [creatingSession, setCreatingSession] = useState(false);

  const [qrSession, setQrSession] = useState<WhatsappSession | null>(null);
  const [qr, setQr] = useState("");
  const [qrStatus, setQrStatus] = useState("");
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState("");
  const [qrMode, setQrMode] = useState<"qr" | "phone">("qr");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [pairingError, setPairingError] = useState("");
  const [pairingLoading, setPairingLoading] = useState(false);

  const [userModal, setUserModal] = useState(false);
  const [userForm, setUserForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "agent",
    phone: "",
  });
  const [savingUser, setSavingUser] = useState(false);
  const [editingUser, setEditingUser] = useState<TenantUser | null>(null);
  const [editUserForm, setEditUserForm] = useState({
    name: "",
    phone: "",
    role: "agent",
    password: "",
  });
  const [savingEditUser, setSavingEditUser] = useState(false);

  const [companyForm, setCompanyForm] = useState({
    name: "",
    defaultMode: "approve",
    aiModel: "",
    aiEmbeddingModel: "",
    autoReply: true,
    timezone: "Africa/Maputo",
    escalationEnabled: false,
    escalationUserId: "",
    escalationWhatsapp: true,
    escalationEmail: false,
    escalationCooldownMinutes: 30,
    escalationSlaEnabled: false,
    escalationSlaMinutes: 30,
    escalationSecondAfterMinutes: 60,
    escalationSecondUserId: "",
  });
  const [savingCompany, setSavingCompany] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      const data = await api.get<WhatsappSession[]>("/waha/sessions");
      setSessions(data);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const data = await api.get<TenantUser[]>("/users");
      setUsers(data);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadTenant = useCallback(async () => {
    try {
      const data = await api.get<Tenant>("/users/tenant");
      setTenant(data);
      setCompanyForm({
        name: data.name,
        defaultMode: data.settings?.defaultMode ?? "approve",
        aiModel: data.settings?.aiModel ?? "",
        aiEmbeddingModel: data.settings?.aiEmbeddingModel ?? "",
        autoReply: data.settings?.autoReply ?? true,
        timezone: data.settings?.timezone ?? "Africa/Maputo",
        escalationEnabled: data.settings?.escalationEnabled ?? false,
        escalationUserId: data.settings?.escalationUserId ?? "",
        escalationWhatsapp: data.settings?.escalationWhatsapp ?? true,
        escalationEmail: data.settings?.escalationEmail ?? false,
        escalationCooldownMinutes:
          data.settings?.escalationCooldownMinutes ?? 30,
        escalationSlaEnabled: data.settings?.escalationSlaEnabled ?? false,
        escalationSlaMinutes: data.settings?.escalationSlaMinutes ?? 30,
        escalationSecondAfterMinutes:
          data.settings?.escalationSecondAfterMinutes ?? 60,
        escalationSecondUserId: data.settings?.escalationSecondUserId ?? "",
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    Promise.all([loadSessions(), loadUsers(), loadTenant()]).finally(() =>
      setLoading(false),
    );
  }, [loadSessions, loadUsers, loadTenant]);

  useEffect(() => {
    if (!qrSession) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let refreshing = false;
    let currentStatus = qrSession.status;

    const applyStatus = (status: string) => {
      currentStatus = status;
      setQrStatus(status);
    };

    const fetchQr = async (showLoading: boolean) => {
      if (refreshing) return;
      refreshing = true;
      if (showLoading) setQrLoading(true);
      try {
        const code = await api.get<{ status: string; dataUrl: string | null }>(
          `/waha/sessions/${qrSession.id}/qr`,
        );
        if (cancelled) return;
        applyStatus(code.status);
        setQrError("");
        if (code.status === "WORKING") {
          setQr("");
          setNotice("WhatsApp ligado com sucesso!");
          await loadSessions();
        } else if (code.dataUrl) {
          setQr(code.dataUrl);
        }
      } catch (err) {
        if (!cancelled) setQrError((err as Error).message);
      } finally {
        if (!cancelled && showLoading) setQrLoading(false);
        refreshing = false;
      }
    };

    const refreshStatus = async () => {
      try {
        const status = await api.get<{ session: WhatsappSession }>(
          `/waha/sessions/${qrSession.id}/status`,
        );
        if (cancelled) return;
        applyStatus(status.session.status);
        if (status.session.status === "WORKING") {
          setQr("");
          setNotice("WhatsApp ligado com sucesso!");
          if (timer) clearInterval(timer);
          await loadSessions();
        }
      } catch {
        /* ignore polling errors */
      }
    };

    setQrError("");
    setPairingError("");
    if (qrMode === "qr") {
      void fetchQr(true);
    } else {
      setQrLoading(false);
    }
    timer = setInterval(() => {
      void refreshStatus();
      if (
        qrMode === "qr" &&
        (currentStatus === "SCAN_QR_CODE" || currentStatus === "STARTING")
      ) {
        void fetchQr(false);
      }
    }, 4000);

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [qrSession, qrMode, loadSessions]);

  const createSession = async () => {
    setCreatingSession(true);
    try {
      await api.post("/waha/sessions", sessionForm);
      setSessionModal(false);
      await loadSessions();
      setNotice("Sessão criada. Clica em Conectar para ler o QR.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreatingSession(false);
    }
  };

  const requestPairingCode = async () => {
    if (!qrSession) return;
    setPairingLoading(true);
    setPairingError("");
    setPairingCode("");
    try {
      const result = await api.post<{
        status: string;
        code: string | null;
        session: WhatsappSession;
      }>(`/waha/sessions/${qrSession.id}/pairing-code`, { phoneNumber });
      setQrStatus(result.status);
      if (result.code) {
        setPairingCode(result.code);
      }
      if (result.status === "WORKING") {
        setNotice("WhatsApp ligado com sucesso!");
        await loadSessions();
      }
    } catch (err) {
      setPairingError((err as Error).message);
    } finally {
      setPairingLoading(false);
    }
  };

  const sessionAction = async (
    session: WhatsappSession,
    action: "start" | "stop" | "restart" | "logout",
  ) => {
    try {
      await api.post(`/waha/sessions/${session.id}/${action}`);
      await loadSessions();
      setNotice(`Sessão ${action} executado.`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const syncHistory = async (session: WhatsappSession) => {
    try {
      await api.post(`/waha/sessions/${session.id}/sync-history`, {});
      setNotice("Importação de histórico agendada. As conversas aparecem em instantes.");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteSession = async (session: WhatsappSession) => {
    if (!window.confirm(`Eliminar a sessão ${session.label}?`)) return;
    try {
      await api.delete(`/waha/sessions/${session.id}`);
      await loadSessions();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const createUser = async () => {
    setSavingUser(true);
    try {
      await api.post("/users", {
        ...userForm,
        phone: userForm.phone.trim() || undefined,
      });
      setUserModal(false);
      setUserForm({
        name: "",
        email: "",
        password: "",
        role: "agent",
        phone: "",
      });
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingUser(false);
    }
  };

  const openEditUser = (item: TenantUser) => {
    setEditingUser(item);
    setEditUserForm({
      name: item.name,
      phone: item.phone ?? "",
      role: item.role,
      password: "",
    });
  };

  const saveEditUser = async () => {
    if (!editingUser) return;
    setSavingEditUser(true);
    try {
      await api.patch(`/users/${editingUser.id}`, {
        name: editUserForm.name.trim(),
        phone: editUserForm.phone.trim() || null,
        role: editUserForm.role,
        ...(editUserForm.password
          ? { password: editUserForm.password }
          : {}),
      });
      setEditingUser(null);
      setNotice("Utilizador atualizado.");
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingEditUser(false);
    }
  };

  const toggleUserStatus = async (item: TenantUser) => {    try {
      const updated = await api.patch<TenantUser>(`/users/${item.id}`, {
        status: item.status === "active" ? "inactive" : "active",
      });
      setUsers((current) =>
        current.map((entry) => (entry.id === updated.id ? { ...entry, ...updated } : entry)),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const saveCompany = async () => {
    setSavingCompany(true);
    try {
      await api.patch("/users/tenant", {
        name: companyForm.name,
        defaultMode: companyForm.defaultMode,
        aiModel: companyForm.aiModel || undefined,
        aiEmbeddingModel: companyForm.aiEmbeddingModel || undefined,
        autoReply: companyForm.autoReply,
        timezone: companyForm.timezone,
        escalationEnabled: companyForm.escalationEnabled,
        escalationUserId: companyForm.escalationUserId || null,
        escalationWhatsapp: companyForm.escalationWhatsapp,
        escalationEmail: companyForm.escalationEmail,
        escalationCooldownMinutes: companyForm.escalationCooldownMinutes,
        escalationSlaEnabled: companyForm.escalationSlaEnabled,
        escalationSlaMinutes: companyForm.escalationSlaMinutes,
        escalationSecondAfterMinutes: companyForm.escalationSecondAfterMinutes,
        escalationSecondUserId: companyForm.escalationSecondUserId || null,
      });
      setNotice("Definições da empresa guardadas.");
      await loadTenant();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingCompany(false);
    }
  };

  if (loading) return <Loading />;

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Definições"
        description="Liga o WhatsApp, gere a equipa e configura a empresa."
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(
          [
            { key: "whatsapp", label: "WhatsApp", icon: Smartphone },
            { key: "team", label: "Equipa", icon: Users },
            { key: "company", label: "Empresa", icon: Building2 },
          ] as { key: Tab; label: string; icon: any }[]
        ).map((item) => (
          <button
            key={item.key}
            onClick={() => {
              setTab(item.key);
              setError("");
              setNotice("");
            }}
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

      {tab === "whatsapp" && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Sessões WhatsApp (WAHA)</h2>
              <p className="text-xs text-slate-500">
                Cada sessão corresponde a um número ligado.
              </p>
            </div>
            <Button size="sm" onClick={() => setSessionModal(true)}>
              <Plus className="h-4 w-4" /> Nova sessão
            </Button>
          </div>

          {sessions.length === 0 ? (
            <EmptyState
              icon={<Smartphone className="h-10 w-10" />}
              title="Sem sessões"
              description="Cria uma sessão e lê o QR Code com o WhatsApp do teu telemóvel."
              action={<Button onClick={() => setSessionModal(true)}>Criar sessão</Button>}
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-4"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                    <Smartphone className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-slate-800">
                        {session.label}
                      </p>
                      {session.isDefault && <Badge tone="purple">Padrão</Badge>}
                      <SessionStatus status={session.status} />
                    </div>
                    <p className="text-xs text-slate-500">
                      {session.phoneNumber ? `+${session.phoneNumber}` : "Sem número"} ·{" "}
                      {session.engine} · {session.wahaSessionName}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Atualizado {formatDateTime(session.lastStatusAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      onClick={() => {
                        setQr("");
                        setQrError("");
                        setQrMode("qr");
                        setPhoneNumber(session.phoneNumber ?? "");
                        setPairingCode("");
                        setPairingError("");
                        setQrStatus(session.status);
                        setQrSession(session);
                      }}
                    >
                      <QrCode className="h-4 w-4" /> Conectar
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void sessionAction(session, "restart")}
                      title="Reiniciar"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                    {session.status === "WORKING" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void syncHistory(session)}
                        title="Importar histórico"
                      >
                        <History className="h-4 w-4" />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void sessionAction(session, "stop")}
                      title="Parar"
                    >
                      <Square className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void sessionAction(session, "logout")}
                      title="Desligar"
                    >
                      <LogOut className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void deleteSession(session)}
                      title="Eliminar"
                      className="text-red-500 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "team" && (
        <Card>
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">Equipa</h2>
            {(user?.role === "owner" || user?.role === "admin") && (
              <Button size="sm" onClick={() => setUserModal(true)}>
                <Plus className="h-4 w-4" /> Novo utilizador
              </Button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {users.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 px-4 py-3"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                  {item.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-800">{item.name}</p>
                  <p className="text-xs text-slate-500">{item.email}</p>
                  {item.phone && (
                    <p className="text-[11px] text-slate-400">{item.phone}</p>
                  )}
                </div>
                <Badge tone={item.role === "owner" ? "purple" : item.role === "admin" ? "blue" : "slate"}>
                  {item.role}
                </Badge>
                <button onClick={() => void toggleUserStatus(item)}>
                  <Badge tone={item.status === "active" ? "green" : "red"}>
                    {item.status === "active" ? "Ativo" : "Inativo"}
                  </Badge>
                </button>
                {(user?.role === "owner" || user?.role === "admin") && (
                  <button
                    onClick={() => openEditUser(item)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    title="Editar utilizador"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
                <span className="text-[11px] text-slate-400">
                  {formatDateTime(item.lastLoginAt)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === "company" && (
        <Card className="max-w-2xl p-5">
          <div className="space-y-4">
            <Field label="Nome da empresa">
              <Input
                value={companyForm.name}
                onChange={(event) =>
                  setCompanyForm((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Modo padrão">
                <Select
                  value={companyForm.defaultMode}
                  onChange={(event) =>
                    setCompanyForm((current) => ({
                      ...current,
                      defaultMode: event.target.value,
                    }))
                  }
                >
                  <option value="auto">Automático</option>
                  <option value="approve">Aprovação</option>
                  <option value="suggest">Sugestão</option>
                </Select>
              </Field>
              <Field label="Timezone">
                <Input
                  value={companyForm.timezone}
                  onChange={(event) =>
                    setCompanyForm((current) => ({
                      ...current,
                      timezone: event.target.value,
                    }))
                  }
                />
              </Field>
              <Field label="Modelo de chat (Ollama)">
                <Input
                  value={companyForm.aiModel}
                  onChange={(event) =>
                    setCompanyForm((current) => ({
                      ...current,
                      aiModel: event.target.value,
                    }))
                  }
                  placeholder="qwen2.5:1.5b-instruct"
                />
              </Field>
              <Field label="Modelo de embeddings">
                <Input
                  value={companyForm.aiEmbeddingModel}
                  onChange={(event) =>
                    setCompanyForm((current) => ({
                      ...current,
                      aiEmbeddingModel: event.target.value,
                    }))
                  }
                  placeholder="nomic-embed-text"
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={companyForm.autoReply}
                onChange={(event) =>
                  setCompanyForm((current) => ({
                    ...current,
                    autoReply: event.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-slate-300"
              />
              Permitir respostas automáticas da IA (global)
            </label>

            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-800">
                  Escalação para a equipa
                </p>
                <p className="text-xs text-slate-500">
                  Quando a IA não conseguir responder com confiança, notifica um
                  colega por WhatsApp (e/ou email) com a pergunta e o contexto.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={companyForm.escalationEnabled}
                  onChange={(event) =>
                    setCompanyForm((current) => ({
                      ...current,
                      escalationEnabled: event.target.checked,
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300"
                />
                Ativar escalação automática
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Pessoa da equipa">
                  <Select
                    value={companyForm.escalationUserId}
                    disabled={!companyForm.escalationEnabled}
                    onChange={(event) =>
                      setCompanyForm((current) => ({
                        ...current,
                        escalationUserId: event.target.value,
                      }))
                    }
                  >
                    <option value="">Selecionar…</option>
                    {users
                      .filter((item) => item.status === "active")
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                          {item.phone ? ` — ${item.phone}` : " (sem telefone)"}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label="Intervalo mínimo entre avisos (min)">
                  <Input
                    type="number"
                    min={1}
                    max={1440}
                    value={companyForm.escalationCooldownMinutes}
                    disabled={!companyForm.escalationEnabled}
                    onChange={(event) =>
                      setCompanyForm((current) => ({
                        ...current,
                        escalationCooldownMinutes:
                          Number(event.target.value) || 30,
                      }))
                    }
                  />
                </Field>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={companyForm.escalationWhatsapp}
                    disabled={!companyForm.escalationEnabled}
                    onChange={(event) =>
                      setCompanyForm((current) => ({
                        ...current,
                        escalationWhatsapp: event.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Notificar por WhatsApp
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={companyForm.escalationEmail}
                    disabled={!companyForm.escalationEnabled}
                    onChange={(event) =>
                      setCompanyForm((current) => ({
                        ...current,
                        escalationEmail: event.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Notificar por email
                </label>
              </div>

              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={companyForm.escalationSlaEnabled}
                    disabled={!companyForm.escalationEnabled}
                    onChange={(event) =>
                      setCompanyForm((current) => ({
                        ...current,
                        escalationSlaEnabled: event.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Ativar SLA: lembrete e segundo responsável
                </label>
                <p className="text-[11px] text-slate-500">
                  Se ninguém responder ao aviso inicial, o responsável recebe um
                  lembrete e, depois, outro colega é avisado. O pedido fica
                  registado como “sem resposta” quando o SLA termina.
                </p>
                {companyForm.escalationEnabled &&
                  companyForm.escalationSlaEnabled && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Lembrete após (min)">
                          <Input
                            type="number"
                            min={1}
                            max={1440}
                            value={companyForm.escalationSlaMinutes}
                            onChange={(event) =>
                              setCompanyForm((current) => ({
                                ...current,
                                escalationSlaMinutes:
                                  Number(event.target.value) || 30,
                              }))
                            }
                          />
                        </Field>
                        <Field label="Segundo aviso após (min)">
                          <Input
                            type="number"
                            min={2}
                            max={2880}
                            value={companyForm.escalationSecondAfterMinutes}
                            onChange={(event) =>
                              setCompanyForm((current) => ({
                                ...current,
                                escalationSecondAfterMinutes:
                                  Number(event.target.value) || 60,
                              }))
                            }
                          />
                        </Field>
                      </div>
                      <Field
                        label="Segundo responsável (opcional)"
                        hint="Se não escolheres ninguém, usamos um owner/admin ativo (exceto o responsável inicial)."
                      >
                        <Select
                          value={companyForm.escalationSecondUserId}
                          onChange={(event) =>
                            setCompanyForm((current) => ({
                              ...current,
                              escalationSecondUserId: event.target.value,
                            }))
                          }
                        >
                          <option value="">Owner/admin ativo (automático)</option>
                          {users
                            .filter(
                              (item) =>
                                item.status === "active" &&
                                item.id !== companyForm.escalationUserId,
                            )
                            .map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                                {item.phone
                                  ? ` — ${item.phone}`
                                  : " (sem telefone)"}
                              </option>
                            ))}
                        </Select>
                      </Field>
                    </>
                  )}
              </div>

              {companyForm.escalationEmail && (
                <p className="text-[11px] text-slate-500">
                  O envio de email requer SMTP configurado no servidor
                  (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`).
                </p>
              )}
              {companyForm.escalationEnabled &&
                !companyForm.escalationUserId && (
                  <p className="text-xs text-amber-600">
                    Escolhe uma pessoa da equipa para receber as escalações.
                  </p>
                )}
            </div>

            <div className="flex justify-end">
              <Button onClick={() => void saveCompany()} disabled={savingCompany}>
                {savingCompany && (
                  <Spinner className="h-4 w-4 border-white/40 border-t-white" />
                )}
                Guardar
              </Button>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
              <p>Tenant: {tenant?.slug}</p>
              <p>Plano: {tenant?.plan}</p>
              <p>Estado: {tenant?.status}</p>
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={sessionModal}
        onClose={() => setSessionModal(false)}
        title="Nova sessão WhatsApp"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSessionModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void createSession()}
              disabled={creatingSession || !sessionForm.label.trim()}
            >
              {creatingSession && (
                <Spinner className="h-4 w-4 border-white/40 border-t-white" />
              )}
              Criar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nome">
            <Input
              value={sessionForm.label}
              onChange={(event) =>
                setSessionForm((current) => ({
                  ...current,
                  label: event.target.value,
                }))
              }
            />
          </Field>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
            O motor (NOWEB, WEBJS ou GOWS) é definido globalmente pelo WAHA.
          </p>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={sessionForm.isDefault}
              onChange={(event) =>
                setSessionForm((current) => ({
                  ...current,
                  isDefault: event.target.checked,
                }))
              }
              className="h-4 w-4 rounded border-slate-300"
            />
            Usar como sessão padrão
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={sessionForm.syncHistory}
              onChange={(event) =>
                setSessionForm((current) => ({
                  ...current,
                  syncHistory: event.target.checked,
                }))
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
            />
            <span>
              Importar histórico ao ligar
              <span className="block text-xs text-slate-400">
                Ativa o store da WAHA. Tem de ser definido antes de ler o QR; em
                sessões já criadas pode ser preciso recriá-las.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={sessionForm.fullSync}
              disabled={!sessionForm.syncHistory}
              onChange={(event) =>
                setSessionForm((current) => ({
                  ...current,
                  fullSync: event.target.checked,
                }))
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 disabled:opacity-40"
            />
            <span>
              Sincronização completa (~1 ano)
              <span className="block text-xs text-slate-400">
                Desligado ≈ 3 meses; ligado ≈ 1 ano (máx. 100k mensagens por
                conversa).
              </span>
            </span>
          </label>
        </div>
      </Modal>

      <Modal
        open={!!qrSession}
        onClose={() => {
          setQrSession(null);
          setQrError("");
          setPairingError("");
          void loadSessions();
        }}
        title={`Conectar ${qrSession?.label ?? ""}`}
        description="Escolhe ligar por QR Code ou por número de telefone."
        footer={
          <>
            {qrMode === "qr" && (
              <Button
                variant="secondary"
                onClick={() => {
                  if (qrSession) {
                    setQr("");
                    setQrError("");
                    setQrLoading(true);
                    setQrSession({ ...qrSession });
                  }
                }}
              >
                Atualizar QR
              </Button>
            )}
            <Button
              onClick={() => {
                setQrSession(null);
                setQrError("");
                setPairingError("");
                void loadSessions();
              }}
            >
              Fechar
            </Button>
          </>
        }
      >
        <div className="space-y-4 py-2">
          <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => {
                setQrMode("qr");
                setQrError("");
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition ${
                qrMode === "qr"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <QrCode className="h-4 w-4" /> QR Code
            </button>
            <button
              type="button"
              onClick={() => {
                setQrMode("phone");
                setPairingError("");
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition ${
                qrMode === "phone"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Phone className="h-4 w-4" /> Número de telefone
            </button>
          </div>

          <div className="flex justify-center">
            <SessionStatus status={qrStatus} />
          </div>

          {qrStatus === "WORKING" ? (
            <p className="py-8 text-center text-sm text-emerald-600">
              Sessão ligada com sucesso. Já podes fechar esta janela.
            </p>
          ) : qrMode === "qr" ? (
            <div className="flex flex-col items-center gap-3">
              {qr ? (
                <img
                  src={qr}
                  alt="QR Code WhatsApp"
                  className="h-64 w-64 rounded-lg border border-slate-200 bg-white p-2"
                />
              ) : (
                <div className="flex h-64 w-64 items-center justify-center rounded-lg border border-dashed border-slate-300 px-4">
                  {qrLoading ? (
                    <Spinner />
                  ) : qrError ? (
                    <p className="text-center text-xs text-rose-600">{qrError}</p>
                  ) : (
                    <p className="text-sm text-slate-400">Sem QR disponível</p>
                  )}
                </div>
              )}
              {qrError && qr && (
                <p className="max-w-xs text-center text-xs text-rose-600">{qrError}</p>
              )}
              <p className="text-center text-xs text-slate-500">
                O QR expira em poucos segundos. Se falhar, clica em Atualizar QR.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <Field
                label="Número de telefone"
                hint="Inclui o indicativo do país, sem +. Exemplo: 258840000000"
              >
                <Input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="258840000000"
                  value={phoneNumber}
                  onChange={(event) => setPhoneNumber(event.target.value)}
                />
              </Field>
              <Button
                className="w-full"
                onClick={() => void requestPairingCode()}
                disabled={
                  pairingLoading || phoneNumber.replace(/\D/g, "").length < 8
                }
              >
                {pairingLoading && (
                  <Spinner className="mr-2 h-4 w-4 border-white/40 border-t-white" />
                )}
                Gerar código
              </Button>
              {pairingError && (
                <p className="text-center text-xs text-rose-600">{pairingError}</p>
              )}
              {pairingCode && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-center text-xs font-medium uppercase tracking-wide text-slate-500">
                    Código de emparelhamento
                  </p>
                  <p className="text-center font-mono text-3xl tracking-[0.2em] text-slate-900">
                    {pairingCode}
                  </p>
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => {
                      void navigator.clipboard?.writeText(pairingCode);
                      setNotice("Código copiado.");
                    }}
                  >
                    <Copy className="mr-2 h-4 w-4" /> Copiar código
                  </Button>
                  <p className="text-center text-xs text-slate-500">
                    No WhatsApp: Dispositivos ligados → Ligar dispositivo →
                    Ligar com número de telefone.
                  </p>
                </div>
              )}
              <p className="text-center text-xs text-slate-500">
                Se o código não funcionar, usa a opção QR Code.
              </p>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={userModal}
        onClose={() => setUserModal(false)}
        title="Novo utilizador"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUserModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void createUser()}
              disabled={
                savingUser ||
                !userForm.name.trim() ||
                !userForm.email.trim() ||
                userForm.password.length < 6
              }
            >
              {savingUser && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Criar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nome">
            <Input
              value={userForm.name}
              onChange={(event) =>
                setUserForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={userForm.email}
              onChange={(event) =>
                setUserForm((current) => ({ ...current, email: event.target.value }))
              }
            />
          </Field>
          <Field label="WhatsApp / Telefone">
            <Input
              value={userForm.phone}
              onChange={(event) =>
                setUserForm((current) => ({ ...current, phone: event.target.value }))
              }
              placeholder="Ex.: +258 84 000 0000"
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={userForm.password}
              onChange={(event) =>
                setUserForm((current) => ({
                  ...current,
                  password: event.target.value,
                }))
              }
            />
          </Field>
          <Field label="Papel">
            <Select
              value={userForm.role}
              onChange={(event) =>
                setUserForm((current) => ({ ...current, role: event.target.value }))
              }
            >
              <option value="agent">Agente</option>
              <option value="admin">Admin</option>
              <option value="owner">Owner</option>
            </Select>
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!editingUser}
        onClose={() => setEditingUser(null)}
        title="Editar utilizador"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingUser(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void saveEditUser()}
              disabled={savingEditUser || !editUserForm.name.trim()}
            >
              {savingEditUser && (
                <Spinner className="h-4 w-4 border-white/40 border-t-white" />
              )}
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nome">
            <Input
              value={editUserForm.name}
              onChange={(event) =>
                setEditUserForm((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </Field>
          <Field label="WhatsApp / Telefone">
            <Input
              value={editUserForm.phone}
              onChange={(event) =>
                setEditUserForm((current) => ({
                  ...current,
                  phone: event.target.value,
                }))
              }
              placeholder="Ex.: +258 84 000 0000"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Papel">
              <Select
                value={editUserForm.role}
                onChange={(event) =>
                  setEditUserForm((current) => ({
                    ...current,
                    role: event.target.value,
                  }))
                }
              >
                <option value="agent">Agente</option>
                <option value="admin">Admin</option>
                <option value="owner">Owner</option>
              </Select>
            </Field>
            <Field label="Nova password (opcional)">
              <Input
                type="password"
                value={editUserForm.password}
                onChange={(event) =>
                  setEditUserForm((current) => ({
                    ...current,
                    password: event.target.value,
                  }))
                }
                placeholder="Deixa vazio para manter"
              />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  );
}
