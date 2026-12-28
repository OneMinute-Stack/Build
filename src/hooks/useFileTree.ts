import { selectionRange, visibleEntries } from "../services/explorerSelection";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createEntry, listDirectory, type FileEntry } from "../services/workspace";
import { readLocalState, saveLocalState } from "../services/ideSession";
// Hide known OS metadata files only; dotfiles and all folders remain visible.
const systemFiles = new Set([".DS_Store", "Thumbs.db", "ehthumbs.db", "desktop.ini", ".directory"]);
export type DirectoryState = { entries?: FileEntry[]; loading?: boolean; error?: string };
export function useFileTree(workspace: string, rootPath = "") {
  const [directories, setDirectories] = useState<Record<string, DirectoryState>>({});
  const sessionKey = `oms.ide.explorer:${workspace}:${rootPath}`;
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const saved = readLocalState<unknown>(sessionKey, []);
    return new Set([rootPath, ...(Array.isArray(saved) ? saved.filter((path): path is string => typeof path === "string") : [])]);
  });
  const [selection, select] = useState<{ target: FileEntry; anchor: string; paths?: Set<string> } | null>(null);
  const selected = selection?.target ?? null;
  const selectedEntries = useMemo(() => {
    if (!selection) return [];
    const paths = selection.paths;
    if (!paths) return [selection.target];
    // Refreshing the tree must never silently add new files to a pending action.
    return visibleEntries(directories, expanded, rootPath).filter(entry => paths.has(entry.path));
  }, [selection, directories, expanded, rootPath]);
  const selectedPaths = useMemo(() => new Set(selectedEntries.map(entry => entry.path)), [selectedEntries]);
  function setSelected(entry: FileEntry | null) {
    select(entry && { target: entry, anchor: entry.path });
  }
  function extendSelection(target: FileEntry, fallback: string | null) {
    const anchor = selection?.anchor ?? fallback;
    const rows = selectionRange(visibleEntries(directories, expanded, rootPath), anchor, target);
    const paths = new Set(rows.map(row => row.path));
    select({ target, anchor: anchor && paths.has(anchor) ? anchor : target.path, paths });
  }
  const [draft, setDraft] = useState<{ parent: string; directory: boolean } | null>(null);
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const creationLock = useRef(false);
  const requests = useRef(new Map<string, Promise<FileEntry[]>>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(async (path: string) => {
    setDirectories(current => ({ ...current, [path]: { ...current[path], loading: true, error: undefined } }));
    let request = requests.current.get(path);
    if (!request) { request = listDirectory(workspace, path); requests.current.set(path, request); }
    try {
      const entries = (await request).filter(entry => entry.directory || !systemFiles.has(entry.name));
      if (alive.current) setDirectories(current => ({ ...current, [path]: { entries } }));
    } catch (error) {
      if (alive.current) setDirectories(current => ({ ...current, [path]: { error: String(error) } }));
    } finally { requests.current.delete(path); }
  }, [workspace]);
  useEffect(() => { for (const path of expanded) void load(path); }, [load, rootPath]);
  useEffect(() => { saveLocalState(sessionKey, [...expanded]); }, [sessionKey, expanded]);
  function toggle(path: string) {
    const opening = !expanded.has(path);
    setExpanded(current => { const next = new Set(current); if (opening) next.add(path); else next.delete(path); return next; });
    if (opening && !directories[path]?.entries) void load(path);
  }
  function refresh() {
    setDirectories(current => Object.fromEntries(Object.entries(current).filter(([path]) => expanded.has(path))));
    for (const path of expanded) void load(path);
  }
  function collapseAll() {
    setExpanded(new Set([""]));
    setSelected(null);
    setDraft(null);
  }
  function startCreate(directory: boolean, target = selected) {
    if (creationLock.current) return;
    const parent = target?.directory ? target.path : target?.path.split("/").slice(0, -1).join("/") ?? "";
    setExpanded(current => new Set([...current, parent]));
    setDraft({ parent, directory });
    setCreateError("");
    if (!directories[parent]?.entries) void load(parent);
  }
  function cancelCreate() { if (!creationLock.current) { setDraft(null); setCreateError(""); } }
  async function submitCreate(name: string): Promise<FileEntry | undefined> {
    if (!draft || creationLock.current) return;
    creationLock.current = true;
    setCreating(true);
    setCreateError("");
    try {
      const entry = await createEntry(workspace, draft.parent, name, draft.directory);
      if (!alive.current) return;
      setDraft(null);
      setSelected(entry);
      // A listing already in flight may predate creation. Refresh only its parent afterward.
      await requests.current.get(draft.parent)?.catch(() => {});
      await load(draft.parent);
      return entry;
    } catch (error) { if (alive.current) setCreateError(String(error)); }
    finally { creationLock.current = false; if (alive.current) setCreating(false); }
  }
  async function reloadAfterMutation(entry: FileEntry | null) {
    await Promise.allSettled([...requests.current.values()]);
    const parents = [""];
    const parts = entry?.path.split("/").slice(0, -1) ?? [];
    for (let i = 1; i <= parts.length; i++) parents.push(parts.slice(0, i).join("/"));
    setDirectories({});
    setExpanded(new Set(parents));
    setSelected(entry);
    setDraft(null);
    for (const path of parents) await load(path);
  }
  return { reloadAfterMutation, directories, expanded, toggle, refresh, load, selected, selectedEntries, selectedPaths, setSelected, extendSelection, draft, createError, creating, startCreate, cancelCreate, submitCreate, collapseAll };

}
