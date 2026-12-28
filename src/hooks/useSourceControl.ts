import { useCallback, useEffect, useRef, useState } from "react";
import { gitAction, gitRepositories, gitStatus, type GitRepository, type GitRequest, type GitStatus } from "../services/git";

type Options = { workspace: string; enabled: boolean; disabled: boolean; beforeAction: (request: GitRequest) => Promise<void>; onWorktreeChanged: () => Promise<void> };
export function useSourceControl({ workspace, enabled, disabled, beforeAction, onWorktreeChanged }: Options) {
  const [repositories, setRepositories] = useState<GitRepository[]>([]);
  const [repository, setRepository] = useState<string | null>(null);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const selected = useRef<string | null>(null);
  const sequence = useRef(0);
  const alive = useRef(true);
  const lock = useRef(false);
  const callbacks = useRef({ beforeAction, onWorktreeChanged }); callbacks.current = { beforeAction, onWorktreeChanged };
  useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current++; }; }, []);
  const refresh = useCallback(async (rescan = false) => {
    const request = ++sequence.current;
    setLoading(true);
    try {
      let repo = selected.current;
      if (rescan || !repo) {
        const list = await gitRepositories(workspace);
        if (!alive.current || request !== sequence.current) return;
        setRepositories(list);
        if (!list.some(item => item.path === repo)) repo = list[0]?.path ?? null;
        selected.current = repo; setRepository(repo);
      }
      const next = repo ? await gitStatus(workspace, repo) : null;
      if (alive.current && request === sequence.current) { setStatus(next); setLoaded(true); setRevision(value => value + 1); }
    } catch (cause) { if (alive.current && request === sequence.current) { setError(String(cause)); setStatus(null); } }
    finally { if (alive.current && request === sequence.current) setLoading(false); }
  }, [workspace]);
  useEffect(() => {
    if (!enabled || disabled || lock.current) return;
    void refresh();
    const focus = () => { if (!lock.current) void refresh(); };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [enabled, disabled, refresh]);
  async function select(path: string) {
    if (lock.current || disabled) return;
    selected.current = path; setRepository(path); setStatus(null); setError(""); setNotice("");
    await refresh();
  }
  async function run(request: GitRequest): Promise<boolean> {
    if (lock.current || disabled || loading) return false;
    lock.current = true; setWorking(request.action); setError(""); setNotice("");
    let success = false;
    try {
      await callbacks.current.beforeAction(request);
      await gitAction(workspace, selected.current, request);
      if (!alive.current) return false;
      if (["pull", "switch", "commit", "init"].includes(request.action)) await callbacks.current.onWorktreeChanged();
      success = true;
      setNotice(({ init: "Repository initialized.", stage: "Changes staged.", unstage: "Changes unstaged.", commit: "Commit created.", push: "Push completed.", pull: "Pull completed.", switch: "Branch switched." })[request.action]);
    } catch (cause) { if (alive.current) setError(String(cause)); }
    finally {
      if (alive.current) { await refresh(request.action === "init"); setWorking(null); }
      lock.current = false;
    }
    return success;
  }
  return { repositories, repository, status, loading, loaded, working, error, notice, revision, select, run, refresh: () => { if (!lock.current) { setError(""); setNotice(""); void refresh(true); } } };
}
