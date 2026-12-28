import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { cancelRoute, routeMessage } from "../services/chat/modelRouting";

export function useModelRouting(workspace: string, chat: string | null, visible: boolean, selection: string) {
  const active = useRef<string | undefined>(undefined);
  const [routing, setRouting] = useState(false);
  const stop = useCallback(() => {
    if (!active.current) return;
    cancelRoute(active.current);
    active.current = undefined;
    setRouting(false);
  }, []);
  useLayoutEffect(() => {
    window.addEventListener("build-agent-auth-changed", stop);
    return () => {
      window.removeEventListener("build-agent-auth-changed", stop);
      stop();
    };
  }, [workspace, chat, visible, selection, stop]);
  async function resolve(text: string, choices: Parameters<typeof routeMessage>[2]) {
    if (active.current) return;
    const id = crypto.randomUUID();
    active.current = id;
    setRouting(true);
    try {
      const route = await routeMessage(workspace, text, choices, id);
      if (active.current === id) return { route };
    } catch (error) {
      if (active.current === id) throw error;
    } finally {
      if (active.current === id) {
        active.current = undefined;
        setRouting(false);
      }
    }
  }
  return { routing, stop, resolve };
}
