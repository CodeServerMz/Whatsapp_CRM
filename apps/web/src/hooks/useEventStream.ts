import { useEffect, useRef } from "react";
import { eventsUrl } from "../lib/api";

type Handler = (data: any) => void;

export function useEventStream(
  handlers: Record<string, Handler>,
  enabled = true,
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const source = new EventSource(eventsUrl());
    const listeners: Array<[string, EventListener]> = [];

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
      listeners.push([eventName, listener]);
    }

    return () => {
      for (const [eventName, listener] of listeners) {
        source.removeEventListener(eventName, listener);
      }
      source.close();
    };
  }, [enabled]);
}
