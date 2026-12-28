import { readPreferences } from "../services/settings/preferences";
import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Project } from "./useProjectActions";
import { readLocalState, saveLocalState } from "../services/ideSession";

type Launch = { home: boolean; path: string | null };

export function useResumeProject(onRestore: (project: Project) => void) {
  const [restoring, setRestoring] = useState(true);
  const [home, setHome] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(onRestore);
  latest.current = onRestore;
  const request = useRef<Promise<{ home: boolean; project: Project | null }> | null>(null);
  useEffect(() => {
    if (!error || restoring) return;
    const timer = setTimeout(() => setError(""), 3000);
    return () => clearTimeout(timer);
  }, [error, restoring]);
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    const restore = async (launch: Launch, resume: boolean) => {
      const path = launch.path ?? (resume && !launch.home && readPreferences().startup === "Last project" ? readLocalState<string | null>("oms.ide.last-project", null) : null);
      let project: Project | null = null;
      if (typeof path === "string" && path && isTauri()) {
        try { project = await invoke<Project>("open_recent_project", { path }); }
        catch (cause) {
          if (live) setError(String(cause));
          if (!launch.path) saveLocalState("oms.ide.last-project", null);
        }
      }
      return { home: launch.home, project };
    };
    const apply = (result: { home: boolean; project: Project | null }) => {
      if (!live) return;
      if (result.home) setHome(true);
      if (result.project) latest.current(result.project);
    };
    // Subscribe before consuming the queued OS request. The initial promise is
    // shared across StrictMode's effect replay to avoid opening twice.
    let queue = Promise.resolve();
    async function start() {
      if (isTauri()) {
        const unlisten = await getCurrentWebview().listen("desktop-open-project", () => {
          queue = queue.then(async () => {
            if (request.current) await request.current;
            const launch = await invoke<Launch>("desktop_launch");
            apply(await restore(launch, false));
          }).catch(cause => { if (live) setError(String(cause)); });
        });
        if (!live) { unlisten(); return; }
        stop = unlisten;
      }
      request.current ??= (isTauri() ? invoke<Launch>("desktop_launch") : Promise.resolve({ home: false, path: null }))
        .then(launch => restore(launch, true));
      apply(await request.current);
    }
    void start().catch(cause => { if (live) setError(String(cause)); }).finally(() => { if (live) setRestoring(false); });
    return () => { live = false; stop?.(); };
  }, []);
  return { restoring, home, error };
}
