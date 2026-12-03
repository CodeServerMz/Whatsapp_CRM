import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Bot, Loader2, MessageSquare, ShieldCheck, Zap } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { Button, ErrorMessage, Input, Field } from "../components/ui";

type Mode = "login" | "register";

export default function Login() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    companyName: "",
    slug: "",
    name: "",
    email: "admin@codezap.local",
    password: "admin123",
  });

  if (user) return <Navigate to="/" replace />;

  const update = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(form.email, form.password);
      } else {
        await register({
          companyName: form.companyName,
          slug: form.slug,
          name: form.name,
          email: form.email,
          password: form.password,
        });
      }
      navigate("/", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      <div className="relative hidden flex-1 flex-col justify-between overflow-hidden bg-slate-900 p-10 text-white lg:flex">
        <div className="absolute -right-20 -top-24 h-72 w-72 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-sky-500/20 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <p className="text-lg font-semibold">CodeZapCRM</p>
            <p className="text-xs text-slate-400">Atendimento inteligente no WhatsApp</p>
          </div>
        </div>

        <div className="relative max-w-md">
          <h1 className="text-3xl font-semibold leading-tight">
            Um CRM que aprende com a tua equipa.
          </h1>
          <p className="mt-4 text-sm text-slate-300">
            Liga o WhatsApp via WAHA, cria agentes com IA local (Ollama) e ensina-os
            com a tua base de conhecimento, FAQs, playbooks e feedback humano.
          </p>
          <div className="mt-8 space-y-4">
            {[
              { icon: MessageSquare, text: "Caixa de entrada partilhada com rascunhos IA" },
              { icon: Bot, text: "Agentes automáticos, com aprovação ou sugestão" },
              { icon: ShieldCheck, text: "Guardrails, handoff humano e opt-out" },
            ].map((item) => (
              <div key={item.text} className="flex items-center gap-3 text-sm">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10">
                  <item.icon className="h-4 w-4 text-brand-300" />
                </div>
                <span className="text-slate-200">{item.text}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-slate-500">
          WAHA · Ollama · PostgreSQL + pgvector · Redis
        </p>
      </div>

      <div className="flex flex-1 items-center justify-center bg-white px-6 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center gap-2 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-white">
              <Zap className="h-5 w-5" />
            </div>
            <span className="text-lg font-semibold">CodeZapCRM</span>
          </div>

          <div className="mb-6 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm">
            {(["login", "register"] as Mode[]).map((item) => (
              <button
                key={item}
                onClick={() => {
                  setMode(item);
                  setError("");
                }}
                className={
                  mode === item
                    ? "rounded-md bg-white px-3 py-1.5 font-medium text-slate-900 shadow-sm"
                    : "rounded-md px-3 py-1.5 text-slate-500"
                }
              >
                {item === "login" ? "Entrar" : "Criar empresa"}
              </button>
            ))}
          </div>

          <h2 className="text-xl font-semibold text-slate-900">
            {mode === "login" ? "Bem-vindo de volta" : "Começar agora"}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {mode === "login"
              ? "Entra com a conta da tua equipa."
              : "Cria o teu espaço multi-tenant em segundos."}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "register" && (
              <>
                <Field label="Empresa">
                  <Input
                    value={form.companyName}
                    onChange={(e) => update("companyName", e.target.value)}
                    placeholder="CodeZap Lda"
                    required
                  />
                </Field>
                <Field label="Slug" hint="Apenas letras minúsculas, números e hífen.">
                  <Input
                    value={form.slug}
                    onChange={(e) => update("slug", e.target.value)}
                    placeholder="codezap"
                    required
                  />
                </Field>
                <Field label="O teu nome">
                  <Input
                    value={form.name}
                    onChange={(e) => update("name", e.target.value)}
                    placeholder="Justino Mabui"
                    required
                  />
                </Field>
              </>
            )}

            <Field label="Email">
              <Input
                type="email"
                value={form.email}
                onChange={(e) => update("email", e.target.value)}
                placeholder="nome@empresa.com"
                required
              />
            </Field>
            <Field label="Password">
              <Input
                type="password"
                value={form.password}
                onChange={(e) => update("password", e.target.value)}
                placeholder="••••••••"
                minLength={6}
                required
              />
            </Field>

            <ErrorMessage>{error}</ErrorMessage>

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "login" ? "Entrar" : "Criar conta"}
            </Button>
          </form>

          {mode === "login" && (
            <p className="mt-6 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
              Demo: <strong>admin@codezap.local</strong> / <strong>admin123</strong>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
