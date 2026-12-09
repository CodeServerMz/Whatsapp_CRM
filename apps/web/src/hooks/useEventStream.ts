import { useEffect, useRef } from "react";
import { createEventTicket, eventsUrl } from "../lib/api";

type Handler = (data: any) => void;

export function useEventStream(
  handlers: Record<string, Handler>,
  enabled = true,
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    let source: EventSource | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupSource = () => {
      if (source) {
        source.close();
        source = null;
      }
    };

    const connect = async () => {
      if (closed) return;
      const ticket = await createEventTicket();
      if (closed) return;
      if (!ticket) {
        // Sem sessão válida: tenta novamente mais tarde (ex.: após refresh).
        reconnectTimer = setTimeout(connect, 5000);
        return;
      }

      cleanupSource();
      source = new EventSource(eventsUrl(ticket));

      for (const eventName of Object.keys(handlersRef.current)) {
        const listener = (event: Event) => {
          try {
            const message = event as MessageEvent;
            const data = message.data ? JSON.parse(message.data) : null;
            handlersRef.current[eventName]?.(data);
          } catch {
            /* ignore malformed event */
          }
        };
        source.addEventListener(eventName, listener);
      }

      source.onerror = () => {
        if (closed) return;
        // O ticket é de uso único e o access token pode ter expirado; recomeça.
        cleanupSource();
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 3000);
      };
    };

    void connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      cleanupSource();
    };
  }, [enabled]);
}
