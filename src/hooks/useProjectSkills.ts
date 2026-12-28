import { useEffect, useRef } from "react";
import { syncProjectSkills } from "../services/chat/projectSkills";

export function useProjectSkills(workspace: string, onSync: () => void) {
  const callback = useRef(onSync); callback.current = onSync;
  const pending = useRef<{ workspace: string; request: Promise<number> } | null>(null);
  useEffect(() => {
    let live = true;
    if (pending.current?.workspace !== workspace) {
      pending.current = { workspace, request: syncProjectSkills(workspace) };
    }
    const request = pending.current.request;
    const sync = async () => {
      try {
        const added = await request;
        if (live && added > 0) {
          callback.current();
          window.dispatchEvent(new CustomEvent("project-skills-synced", { detail: { workspace } }));
        }
      } catch { /* Offline or rate-limited: leave project initialization unaffected. */ }
    };
    void sync();
    return () => { live = false; };
  }, [workspace]);
}
