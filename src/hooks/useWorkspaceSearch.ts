import { useEffect, useRef, useState } from "react";
import { listDirectory, readFile } from "../services/workspace";
import { acceptsPath, defaultSearchOptions, type SearchFile, type SearchMatch, type SearchOptions, type SearchSnapshot } from "../services/search";

type EditorSearch = { snapshot: (path: string) => SearchSnapshot | null; replace: (file: SearchFile, matches: SearchMatch[]) => Promise<void> };
export function useWorkspaceSearch(workspace: string, editor: EditorSearch, disabled: boolean) {
  const [options, setOptions] = useState(defaultSearchOptions);
  const [files, setFiles] = useState<SearchFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState("");
  const [mutationError, setMutationError] = useState("");
  const [status, setStatus] = useState("");
  const [refresh, setRefresh] = useState(0);
  const editorRef = useRef(editor); editorRef.current = editor;
  const stop = useRef<() => void>(() => {});
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    let worker: Worker | null = null;
    let rejectPending: ((error: Error) => void) | null = null;
    function cancel() { cancelled = true; worker?.terminate(); rejectPending?.(new Error("Search cancelled.")); }
    stop.current = () => { cancel(); setBusy(false); setStatus("Search cancelled. Refresh to search again."); };
    setFiles([]); setError(""); setStatus("");
    if (!options.query || disabled || replacing) { setBusy(false); return cancel; }
    setBusy(true);
    const timer = window.setTimeout(() => { void run(); }, 250);
    async function match(content: string, limit: number): Promise<{ matches: SearchMatch[]; truncated: boolean }> {
      if (cancelled) throw new Error("Search cancelled.");
      return new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => { worker?.terminate(); reject(new Error("This pattern took too long. Simplify the regular expression.")); }, 1500);
        const fail = (error: Error) => { clearTimeout(timeout); rejectPending = null; reject(error); };
        rejectPending = fail;
        worker!.onmessage = event => { clearTimeout(timeout); rejectPending = null; if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data.result); };
        worker!.onerror = () => fail(new Error("Search worker failed."));
        worker!.postMessage({ content, options, limit });
      });
    }
    async function run() {
      const found: SearchFile[] = [];
      let count = 0, scanned = 0, skipped = 0, directories = 0, replacementSize = 0, limited = false;
      const started = Date.now();
      try {
        worker = new Worker(new URL("../workers/search.worker.ts", import.meta.url), { type: "module" });
        await match("", 1);
        const queue = [""];
        while (queue.length && !cancelled) {
          const directory = queue.pop()!;
          let entries;
          try { entries = await listDirectory(workspace, directory); }
          catch (cause) { if (!directory) throw cause; skipped++; continue; }
          if (cancelled) return;
          directories++;
          for (const entry of entries) {
            if (cancelled) return;
            if (count >= 2000 || scanned >= 10000 || directories >= 2000 || Date.now() - started > 30000) { limited = true; break; }
            if (entry.directory) {
              if (entry.name !== ".git" && acceptsPath(entry.path, "", options.exclude)) queue.push(entry.path);
              continue;
            }
            if (!acceptsPath(entry.path, options.include, options.exclude)) continue;
            scanned++;
            let snapshot;
            try { snapshot = editorRef.current.snapshot(entry.path) ?? await readFile(workspace, entry.path); }
            catch { skipped++; continue; }
            if (cancelled) return;
            const result = await match(snapshot.content, 2000 - count);
            replacementSize += result.matches.reduce((sum, match) => sum + match.replacement.length, 0);
            if (replacementSize > 4 * 1024 * 1024) { limited = true; break; }
            if (result.matches.length) { found.push({ path: entry.path, revision: snapshot.revision, matches: result.matches }); count += result.matches.length; }
            if (result.truncated) limited = true;
            if (scanned % 20 === 0) { setFiles([...found]); setStatus(`Searching… ${scanned} files checked`); }
          }
          if (limited) break;
        }
        if (!cancelled) {
          setFiles(found);
          setStatus(`${count} ${count === 1 ? "result" : "results"} in ${found.length} ${found.length === 1 ? "file" : "files"}${limited ? " · Limit reached; narrow your search" : ""}${skipped ? ` · ${skipped} unreadable, binary, or oversized files/folders skipped` : ""}`);
        }
      } catch (cause) { if (!cancelled) setError(String(cause instanceof Error ? cause.message : cause)); }
      finally { worker?.terminate(); if (!cancelled) setBusy(false); }
    }
    return () => { clearTimeout(timer); cancel(); };
  }, [workspace, options, refresh, disabled, replacing]);

  async function replace(file?: SearchFile, match?: SearchMatch) {
    if (busy || disabled || lock.current || !files.length) return;
    lock.current = true;
    const selected = file ? [file] : files;
    setReplacing(true); setMutationError("");
    let completed = 0;
    try {
      for (const result of selected) {
        if (!mounted.current) return;
        await editorRef.current.replace(result, match ? [match] : result.matches);
        completed++;
      }
    } catch (cause) {
      if (mounted.current) setMutationError(`${completed} files updated before stopping: ${String(cause instanceof Error ? cause.message : cause)}`);
    } finally {
      lock.current = false;
      if (mounted.current) { setReplacing(false); setRefresh(value => value + 1); }
    }
  }
  function update(patch: Partial<SearchOptions>) { setMutationError(""); setOptions(value => ({ ...value, ...patch })); }
  return { options, update, files, busy, replacing, error: mutationError || error, status, replace, cancel: () => stop.current(), refresh: () => setRefresh(value => value + 1), clear: () => update({ query: "" }) };
}
