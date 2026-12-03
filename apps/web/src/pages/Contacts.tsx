import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Search, Trash2, UserRound } from "lucide-react";
import { api } from "../lib/api";
import type { Contact, Paginated } from "../lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorMessage,
  Input,
  Loading,
  Modal,
  PageHeader,
  Spinner,
} from "../components/ui";
import { formatDateTime, initials } from "../lib/utils";

interface ContactForm {
  id?: string;
  phone: string;
  name: string;
  email: string;
  tags: string;
  optOut: boolean;
}

const emptyForm: ContactForm = {
  phone: "",
  name: "",
  email: "",
  tags: "",
  optOut: false,
};

export default function Contacts() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ContactForm>(emptyForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (query) params.set("q", query);
      const data = await api.get<Paginated<Contact>>(
        `/contacts?${params.toString()}`,
      );
      setContacts(data.items);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  const openCreate = () => {
    setForm(emptyForm);
    setModalOpen(true);
  };

  const openEdit = (contact: Contact) => {
    setForm({
      id: contact.id,
      phone: contact.phone,
      name: contact.name ?? "",
      email: contact.email ?? "",
      tags: contact.tags?.join(", ") ?? "",
      optOut: contact.optOut,
    });
    setModalOpen(true);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload = {
        phone: form.phone.trim(),
        name: form.name.trim() || null,
        email: form.email.trim() || null,
        tags: form.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        optOut: form.optOut,
      };
      if (form.id) {
        await api.patch(`/contacts/${form.id}`, payload);
      } else {
        await api.post("/contacts", payload);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (contact: Contact) => {
    if (!window.confirm(`Eliminar o contacto ${contact.phone}?`)) return;
    try {
      await api.delete(`/contacts/${contact.id}`);
      setContacts((current) => current.filter((item) => item.id !== contact.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleOptOut = async (contact: Contact) => {
    try {
      const updated = await api.patch<Contact>(`/contacts/${contact.id}`, {
        optOut: !contact.optOut,
      });
      setContacts((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Contactos"
        description="Gestão dos clientes que falam contigo no WhatsApp."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> Novo contacto
          </Button>
        }
      />

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <Card>
        <div className="border-b border-slate-100 p-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Procurar contactos..."
              className="pl-9"
            />
          </div>
        </div>

        {loading ? (
          <Loading />
        ) : contacts.length === 0 ? (
          <EmptyState
            icon={<UserRound className="h-10 w-10" />}
            title="Sem contactos"
            description="Os contactos são criados automaticamente quando recebes mensagens, ou podes adicionar manualmente."
            action={<Button onClick={openCreate}>Adicionar contacto</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Contacto</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Tags</th>
                  <th className="px-4 py-3">Visto</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contacts.map((contact) => (
                  <tr key={contact.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                          {initials(contact.name ?? contact.pushName ?? contact.phone)}
                        </div>
                        <div>
                          <p className="font-medium text-slate-800">
                            {contact.name ?? contact.pushName ?? "Sem nome"}
                          </p>
                          <p className="text-xs text-slate-500">+{contact.phone}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {contact.email ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(contact.tags ?? []).length === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          contact.tags.map((tag) => (
                            <Badge key={tag} tone="blue">
                              {tag}
                            </Badge>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(contact.lastSeenAt)}
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => void toggleOptOut(contact)}>
                        <Badge tone={contact.optOut ? "red" : "green"}>
                          {contact.optOut ? "Opt-out" : "Ativo"}
                        </Badge>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button
                          onClick={() => openEdit(contact)}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          title="Editar"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => void remove(contact)}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Eliminar"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? "Editar contacto" : "Novo contacto"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => void save()}
              disabled={saving || !form.phone.trim()}
            >
              {saving && <Spinner className="h-4 w-4 border-white/40 border-t-white" />}
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label">Telefone</label>
            <Input
              value={form.phone}
              onChange={(event) =>
                setForm((current) => ({ ...current, phone: event.target.value }))
              }
              placeholder="258840000000"
              disabled={!!form.id}
            />
            <p className="mt-1 text-xs text-slate-400">
              Formato internacional sem +. Ex: 258840000000.
            </p>
          </div>
          <div>
            <label className="label">Nome</label>
            <Input
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder="Nome do cliente"
            />
          </div>
          <div>
            <label className="label">Email</label>
            <Input
              type="email"
              value={form.email}
              onChange={(event) =>
                setForm((current) => ({ ...current, email: event.target.value }))
              }
              placeholder="cliente@email.com"
            />
          </div>
          <div>
            <label className="label">Tags</label>
            <Input
              value={form.tags}
              onChange={(event) =>
                setForm((current) => ({ ...current, tags: event.target.value }))
              }
              placeholder="vip, suporte, lead"
            />
            <p className="mt-1 text-xs text-slate-400">Separadas por vírgulas.</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={form.optOut}
              onChange={(event) =>
                setForm((current) => ({ ...current, optOut: event.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300"
            />
            Não enviar mensagens (opt-out)
          </label>
        </div>
      </Modal>
    </div>
  );
}
