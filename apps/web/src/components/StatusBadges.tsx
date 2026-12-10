import { Badge } from "./ui";

export function ConversationStatus({ status }: { status: string }) {
  const map: Record<string, { tone: any; label: string }> = {
    open: { tone: "green", label: "Aberta" },
    pending: { tone: "yellow", label: "Aguarda humano" },
    closed: { tone: "slate", label: "Fechada" },
  };
  const item = map[status] ?? { tone: "slate", label: status };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}

export function MessageStatus({ status }: { status: string }) {
  const map: Record<string, { tone: any; label: string }> = {
    draft: { tone: "yellow", label: "Rascunho IA" },
    pending: { tone: "slate", label: "Pendente" },
    queued: { tone: "blue", label: "Em fila" },
    sent: { tone: "slate", label: "Enviada" },
    delivered: { tone: "blue", label: "Entregue" },
    read: { tone: "green", label: "Lida" },
    failed: { tone: "red", label: "Falhou" },
    cancelled: { tone: "slate", label: "Descartada" },
  };
  const item = map[status] ?? { tone: "slate", label: status };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}

export function SessionStatus({ status }: { status: string }) {
  const map: Record<string, { tone: any; label: string }> = {
    WORKING: { tone: "green", label: "Ligado" },
    STARTING: { tone: "blue", label: "A iniciar" },
    SCAN_QR_CODE: { tone: "yellow", label: "Aguardando QR" },
    PASSKEY_REQUIRED: { tone: "yellow", label: "Passkey" },
    PASSKEY_CONFIRMATION_REQUIRED: { tone: "yellow", label: "Passkey" },
    STOPPED: { tone: "slate", label: "Parado" },
    FAILED: { tone: "red", label: "Falhou" },
    UNKNOWN: { tone: "slate", label: "Desconhecido" },
  };
  const item = map[status] ?? { tone: "slate", label: status };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}

export function ModeBadge({ mode }: { mode: string }) {
  const map: Record<string, { tone: any; label: string }> = {
    auto: { tone: "green", label: "Automático" },
    approve: { tone: "yellow", label: "Aprovação" },
    suggest: { tone: "blue", label: "Sugestão" },
  };
  const item = map[mode] ?? { tone: "slate", label: mode };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}
