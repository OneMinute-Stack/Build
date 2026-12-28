import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
export function useUnsavedChanges(workspace: string, dirtyPaths: () => string[], save: (path: string) => Promise<boolean>, saving: boolean) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string[] | null>(null);
  const [working, setWorking] = useState(false);
  const resolve = useRef<((allow: boolean) => void) | null>(null);
  const latest = useRef({ dirtyPaths, saving }); latest.current = { dirtyPaths, saving };
  function confirm(paths = latest.current.dirtyPaths()): Promise<boolean> {
    if (latest.current.saving || resolve.current) return Promise.resolve(false);
    if (!paths.length) return Promise.resolve(true);
    setPending(paths);
    return new Promise<boolean>(done => { resolve.current = done; });
  }
  function finish(allow: boolean) { resolve.current?.(allow); resolve.current = null; setPending(null); }
  async function choose(choice: "save" | "discard" | "cancel") {
    if (working) return;
    if (choice !== "save") { finish(choice === "discard"); return; }
    setWorking(true);
    for (const path of pending ?? []) {
      if (!await save(path)) { setWorking(false); finish(false); return; }
    }
    setWorking(false); finish(true);
  }
  const protectedChanges = dirtyPaths().length > 0 || saving;
  useEffect(() => {
    if (isTauri()) void invoke("workspace_set_dirty", { workspace, dirty: protectedChanges }).catch(cause => setError(`Could not protect app quit: ${String(cause)}`));
  }, [workspace, protectedChanges]);
  useEffect(() => {
    return () => { if (isTauri()) void invoke("workspace_set_dirty", { workspace, dirty: false }).catch(() => { }); };
  }, [workspace]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (latest.current.dirtyPaths().length || latest.current.saving) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", beforeUnload);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      void getCurrentWindow().onCloseRequested(async event => {
        if (!latest.current.dirtyPaths().length && !latest.current.saving) return;
        event.preventDefault();
        if (await confirm()) {
          await invoke("workspace_set_dirty", { workspace, dirty: false });
          await getCurrentWindow().destroy();
        }
      }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(cause => { if (!disposed) setError(`Could not protect window close: ${String(cause)}`); });
    }
    return () => { disposed = true; unlisten?.(); window.removeEventListener("beforeunload", beforeUnload); resolve.current?.(false); resolve.current = null; };
  }, []);
  return { protectedChanges, pending, working, confirm, choose, error, setError };
}
