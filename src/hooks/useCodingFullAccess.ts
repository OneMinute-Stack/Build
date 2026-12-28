import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import type { Provider } from "../services/chat/native";

const none = { codex: false, claude: false };

export function useCodingFullAccess(workspace: string, active: boolean, onError: (message: string) => void) {
  const [saved, setSaved] = useState({ workspace: "", grants: none });
  const [changing, setChanging] = useState(false);
  const revision = useRef(0);
  const grants = active && saved.workspace === workspace ? saved.grants : none;

  useEffect(() => {
    if (!active || !isTauri()) return;
    async function refresh() {
      const id = ++revision.current;
      const read = (provider: Provider) => invoke<boolean>("coding_full_access", { workspace, provider });
      try {
        const [codex, claude] = await Promise.all([read("codex"), read("claude")]);
        if (id === revision.current) setSaved({ workspace, grants: { codex: codex === true, claude: claude === true } });
      } catch {
        if (id === revision.current) setSaved({ workspace, grants: none });
      }
    }
    void refresh();
    const dispose = listen("coding-full-access-changed", refresh);
    return () => { revision.current++; void dispose.then(stop => stop()); };
  }, [workspace, active]);

  async function change(provider: Provider, enabled: boolean) {
    if (changing) return false;
    setChanging(true);
    try {
      const result = await invoke<boolean>("coding_full_access", { workspace, provider, enabled });
      if (result !== enabled) return false;
      setSaved(previous => ({ workspace, grants: {
        ...(previous.workspace === workspace ? previous.grants : none), [provider]: enabled,
      } }));
      return true;
    } catch (error) {
      onError(String(error));
      return false;
    } finally { setChanging(false); }
  }
  return { grants, change, changing };
}
