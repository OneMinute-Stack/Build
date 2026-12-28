import { createDesignAutosave } from "../services/designs/autosave";
import { rememberEdit, travelHistory, type DesignHistory } from "../services/designs/history";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyDesignOperation, createDesign, type DesignDocument, type DesignOperation, type DesignTarget } from "../services/designs/model";
import { deleteDesign, listDesigns, saveDesign } from "../services/designs/storage";
import { readLocalState, saveLocalState } from "../services/ideSession";
export type DesignView = { x: number; y: number; zoom: number; selected: string[] };
type Entry = { document: DesignDocument; revision: string | null; saved: DesignDocument | null };
export function useDesignDocuments(workspace: string, enabled: boolean) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const current = useRef(entries);
  const [ready, setReady] = useState(false);
  const [requested, setRequested] = useState(false);
  const loadForContext = useCallback(() => setRequested(true), []);
  const [restored, setRestored] = useState(false);
  const loaded = useRef(false);
  const [error, setError] = useState("");
  // Leaving Design hides the canvas without changing the selected tab.
  const [selectedId, select] = useState<string | null>(null);
  const active = enabled ? selectedId : null;
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ designId: string; nodeId: string }>();
  const [busy, setBusy] = useState(false);
  const queue = useRef(Promise.resolve(true));
  const [autosave] = useState(createDesignAutosave);
  useEffect(() => () => autosave.clear(), [autosave]);
  function scheduleSave(id: string) { autosave.schedule(id, () => { void save(id); }); }
  const histories = useRef(new Map<string, DesignHistory>());
  function history(id: string) { let item = histories.current.get(id); if (!item) { item = { past: [], future: [] }; histories.current.set(id, item); } return item; }
  const views = useRef(new Map<string, DesignView>());
  const key = `oms.designs.tabs:${workspace}`;
  function assign(next: Entry[]) { current.current = next; setEntries(next); }
  useEffect(() => {
    if ((!enabled && !requested) || ready) return;
    let live = true;
    void listDesigns(workspace).then(result => {
      if (!live) return;
      const items = result.documents.map(item => ({ ...item, saved: item.document }));
      loaded.current = true;
      assign(items); setError(result.errors.join("\n")); setReady(true);
    }).catch(cause => { if (live) { setError(String(cause)); setReady(true); } });
    return () => { live = false; };
  }, [workspace, enabled, requested, ready]);
  // Looking up a design from chat must not open tabs or change the saved session.
  useEffect(() => {
    if (!enabled || !ready || !loaded.current || restored) return;
    const session = readLocalState<{ openIds?: string[]; active?: string }>(key, {});
    const ids = Array.isArray(session.openIds) ? session.openIds.filter(id => current.current.some(item => item.document.id === id)) : [];
    setOpenIds(ids); select(session.active && ids.includes(session.active) ? session.active : ids[0] ?? null);
    setRestored(true);
  }, [enabled, ready, restored, key]);
  useEffect(() => {
    // Seed a regular editable document, never clear an existing design's work.
    // Wait for a successful load so a read failure cannot create duplicates.
    if (!enabled || !ready || !loaded.current || current.current.length > 0) return;
    create("Default", "web");
  }, [enabled, ready, entries]);
  useEffect(() => { if (restored) saveLocalState(key, { openIds, active: selectedId }); }, [restored, key, openIds, selectedId]);
  function open(id: string) { if (!current.current.some(entry => entry.document.id === id)) return; setOpenIds(ids => ids.includes(id) ? ids : [...ids, id]); select(id); }
  function create(name: string, target: DesignTarget): boolean {
    try { const document = createDesign(name, target); assign([...current.current, { document, revision: null, saved: null }]); open(document.id); scheduleSave(document.id); return true; }
    catch (cause) { setError(String(cause)); return false; }
  }
  function applyBatch(id: string, operations: DesignOperation[], expectedRevision?: number): boolean {
    try {
      const entry = current.current.find(item => item.document.id === id);
      if (!entry) throw new Error("Design not found");
      if (expectedRevision !== undefined && entry.document.revision !== expectedRevision) throw new Error("Design changed. Read it again before editing.");
      const document = operations.reduce(applyDesignOperation, entry.document);
      const operation = operations.length === 1 ? operations[0] : undefined;
      rememberEdit(history(id), entry.document, operation && "historyGroup" in operation ? operation.historyGroup : undefined); setError("");
      assign(current.current.map(item => item === entry ? { ...entry, document } : item)); scheduleSave(id); return true;
    } catch (cause) { setError(String(cause)); return false; }
  }
  function apply(id: string, operation: DesignOperation): boolean { return applyBatch(id, [operation]); }
  function travel(id: string, direction: "undo" | "redo") {
    const entry = current.current.find(item => item.document.id === id); if (!entry) return;
    const document = travelHistory(history(id), entry.document, direction);
    if (document) { assign(current.current.map(item => item === entry ? { ...entry, document } : item)); scheduleSave(id); }
  }
  // Serialize writes and capture the latest document when each write starts.
  function save(id: string): Promise<boolean> {
    autosave.cancel(id);
    const task = queue.current.then(async () => {
      const entry = current.current.find(item => item.document.id === id);
      if (!entry || entry.document === entry.saved) return true;
      setBusy(true);
      try {
        const revision = await saveDesign(workspace, entry.document, entry.revision);
        assign(current.current.map(item => item.document.id === id ? { ...item, revision, saved: entry.document } : item));
        setError(""); return true;
      } catch (cause) { setError(String(cause)); return false; }
      finally { setBusy(false); }
    });
    queue.current = task; return task;
  }
  async function close(id: string) {
    if (!await save(id)) return;
    // Edits arriving during a save remain open and protected.
    if (current.current.some(entry => entry.document.id === id && entry.document !== entry.saved)) return;
    setOpenIds(ids => ids.filter(value => value !== id));
    select(selected => selected === id ? openIds.filter(value => value !== id).slice(-1)[0] ?? null : selected);
  }
  function remove(id: string): Promise<boolean> {
    // Deletion shares the write queue so a pending autosave cannot recreate a file.
    const task = queue.current.then(async () => {
      const entry = current.current.find(item => item.document.id === id);
      if (!entry) return true;
      if (current.current.length < 2) return false;
      autosave.cancel(id);
      setBusy(true);
      try {
        if (entry.revision) await deleteDesign(workspace, id, entry.revision);
        autosave.cancel(id);
        assign(current.current.filter(item => item.document.id !== id)); setOpenIds(ids => ids.filter(value => value !== id));
        views.current.delete(id); histories.current.delete(id); select(selected => selected === id ? null : selected); return true;
      } catch (cause) { setError(String(cause)); return false; }
      finally { setBusy(false); }
    });
    queue.current = task; return task;
  }
  const dirtyPaths = () => current.current.filter(entry => entry.document !== entry.saved).map(entry => `design:${entry.document.id}`);
  return { loadForContext, focusRequest, reveal: (designId: string, nodeId: string) => { open(designId); setFocusRequest({ designId, nodeId }); }, getDocuments: () => current.current.map(entry => entry.document), applyBatch, documents: entries.map(entry => entry.document), current: entries.find(entry => entry.document.id === active)?.document ?? null, ready, active, selectedId, openIds, busy, error, setError, select, open, create, apply, save, close, remove, dirtyPaths, views: views.current, undo: (id: string) => travel(id, "undo"), redo: (id: string) => travel(id, "redo"), canUndo: !!active && history(active).past.length > 0, canRedo: !!active && history(active).future.length > 0 };
}
