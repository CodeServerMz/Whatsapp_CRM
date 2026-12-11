import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  BookOpen,
  Bot,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  LogOut,
  Menu,
  MessagesSquare,
  Settings,
  ThumbsUp,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { api } from "../lib/api";
import type { EscalationSummary } from "../lib/types";
import { useEventStream } from "../hooks/useEventStream";
import { cn, initials } from "../lib/utils";

const navigation = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/inbox", label: "Conversas", icon: MessagesSquare },
  { to: "/contacts", label: "Contactos", icon: Users },
  { to: "/agents", label: "Agentes IA", icon: Bot },
  { to: "/knowledge", label: "Conhecimento", icon: BookOpen },
  { to: "/playbooks", label: "Playbooks", icon: ListChecks },
  { to: "/feedback", label: "Aprendizagem", icon: ThumbsUp },
  { to: "/escalations", label: "Escalações", icon: LifeBuoy },
  { to: "/settings", label: "Definições", icon: Settings },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [escalations, setEscalations] = useState<EscalationSummary | null>(
    null,
  );

  const loadEscalations = useCallback(async () => {
    try {
      const data = await api.get<EscalationSummary>("/escalations/summary");
      setEscalations(data);
    } catch {
      // O badge é acessório; falhas não devem bloquear a navegação.
    }
  }, []);

  useEffect(() => {
    void loadEscalations();
  }, [loadEscalations]);

  useEventStream(
    {
      "escalation.updated": () => void loadEscalations(),
      "handoff.required": () => void loadEscalations(),
    },
    true,
  );

  return (
    <div className="flex h-screen overflow-hidden bg-slate-100">
      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-slate-900 text-slate-300 transition-transform lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between px-5 py-5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-white">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">CodeZapCRM</p>
              <p className="text-[11px] text-slate-400">WhatsApp + IA</p>
            </div>
          </div>
          <button
            className="rounded p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
            onClick={() => setOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
          {navigation.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                  isActive
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-white",
                )
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              {item.to === "/escalations" &&
                escalations &&
                escalations.open > 0 && (
                  <span
                    title={
                      escalations.unanswered > 0
                        ? `${escalations.unanswered} pedido(s) sem resposta`
                        : `${escalations.open} pedido(s) em aberto`
                    }
                    className={cn(
                      "ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                      escalations.unanswered > 0
                        ? "bg-red-500 text-white"
                        : "bg-amber-300 text-slate-900",
                    )}
                  >
                    {escalations.open}
                  </span>
                )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">
              {initials(user?.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">
                {user?.name}
              </p>
              <p className="truncate text-xs text-slate-400">
                {user?.tenantName} · {user?.role}
              </p>
            </div>
            <button
              onClick={() => void logout()}
              title="Sair"
              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <button
            onClick={() => setOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded bg-brand-500 text-white">
              <Zap className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold">CodeZapCRM</span>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
