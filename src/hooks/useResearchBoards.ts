import { appStorage } from "../services/appStorage";
import { useEffect, useRef, useState } from "react";
import { deleteBoard, listBoards, visibleResearchBoards, saveBoard, readResearchSession, saveResearchSession, type ResearchBoard } from "../services/research";
type ResearchLayout = { researchIds?: string[]; activeResearch?: string | null };
export function useResearchBoards(workspace: string, visible: boolean, layout: ResearchLayout) {
  const [boards, setBoards] = useState<ResearchBoard[]>([]);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const storageKey = `oms.research.lastBoard:${workspace}`;
  const lastBoard = useRef<string | null>(null);
  const activeRef = useRef(active); activeRef.current = active;
  const openRef = useRef(openIds); openRef.current = openIds;
  function remember(id: string | null) {
    if (lastBoard.current === id) return;
    lastBoard.current = id;
    persistSession();
  }
  function persistSession() {
    const id = lastBoard.current, order = current.current.filter(board => board.kind !== "template").map(board => board.id);
    queue.current = queue.current.then(() => saveResearchSession(workspace, id, order)).then(() => {}).catch(e => setError(String(e)));
  }
  function select(id: string | null) {
    activeRef.current = id; setActive(id);
    if (id) remember(id);
  }
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const deleting = useRef(new Set<string>());
  const current = useRef(boards), dirty = useRef(new Set<string>()), queue = useRef(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [revision, refresh] = useState(0);
  function assign(next: ResearchBoard[]) { current.current = next; setBoards(next); }
  useEffect(() => {
    let live = true;
    void Promise.all([listBoards(workspace), readResearchSession(workspace)]).then(async ([items, session]) => {
      let selection = session?.lastBoard ?? null;
      if (session === null) {
        try { selection = localStorage.getItem(storageKey); } catch { /* Old preference may be unavailable. */ }
      }
      // A remembered board can select an existing tab, never reopen a closed one.
      // The project records a null lastBoard when its final tab closes.
      const ids = session?.lastBoard === null || !Array.isArray(layout.researchIds) ? []
        : layout.researchIds.filter(id => items.some(board => board.id === id && board.kind !== "template"));
      if (layout.activeResearch && ids.includes(layout.activeResearch)) selection = layout.activeResearch;
      if (!selection || !ids.includes(selection)) selection = ids[0] ?? null;
      if (session === null && items.length > 0) await saveResearchSession(workspace, selection);
      if (!live) return;
      try { appStorage.removeItem(storageKey); } catch { /* Project session is now authoritative. */ }
      lastBoard.current = selection;
      setOpenIds(ids);
      const order = new Map((session?.boardOrder ?? []).map((id, index) => [id, index]));
      assign([...items].sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size))); setReady(true);
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; clearTimeout(timer.current); };
  }, [workspace, layout]);
  useEffect(() => {
    if (!visible || !ready) return;
    if (current.current.length === 0) create("Default");
    else restore();
  }, [visible, ready]);
  function restore() {
    const id = lastBoard.current;
    if (ready && id && openRef.current.includes(id)) select(id);
  }
  function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    const batch = current.current.filter(b => dirty.current.has(b.id));
    const work = queue.current.then(async () => {
      for (const board of batch) {
        await saveBoard(workspace, board);
        if (current.current.find(b => b.id === board.id) === board) dirty.current.delete(board.id);
      }
      refresh(r => r + 1); setError("");
    });
    queue.current = work.catch(() => {});
    return work.then(() => true, e => { setError(String(e)); return false; });
  }
  function update(board: ResearchBoard) {
    if (deleting.current.has(board.id)) return;
    assign(current.current.map(b => b.id === board.id ? board : b)); dirty.current.add(board.id); refresh(r => r + 1);
    clearTimeout(timer.current); timer.current = setTimeout(() => { void flush(); }, 400);
  }
  function patch(id: string, fields: Partial<Pick<ResearchBoard, "document" | "canvas" | "view">>) {
    const board = current.current.find(item => item.id === id);
    if (board) update({ ...board, ...fields });
  }
  function open(id: string) { if (!current.current.some(b => b.id === id)) return; setOpenIds(ids => ids.includes(id) ? ids : [...ids, id]); select(id); }
  function reorder(id: string, targetId: string, after: boolean) {
    if (!ready || id === targetId) return;
    const board = current.current.find(item => item.id === id);
    if (!board || board.kind === "template" || !current.current.some(item => item.id === targetId && item.kind !== "template")) return;
    const next = current.current.filter(item => item.id !== id);
    next.splice(next.findIndex(item => item.id === targetId) + (after ? 1 : 0), 0, board);
    assign(next); persistSession();
  }
  function create(name: string, reveal = true) {
    const board: ResearchBoard = { version: 1, id: crypto.randomUUID(), name, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
    assign([...current.current, board]); update(board); if (reveal) open(board.id);
    return board.id;
  }
  function createFromTemplate(template: ResearchBoard) {
    const board: ResearchBoard = { ...structuredClone(template), id: crypto.randomUUID(), name: template.name, kind: "canvas" };
    assign([...current.current, board]); update(board); open(board.id);
  }
  async function close(id: string) {
    if (!await flush()) return;
    const remaining = openRef.current.filter(item => item !== id);
    setOpenIds(remaining);
    if (lastBoard.current === id) remember(remaining[0] ?? null);
    if (activeRef.current === id) select(remaining[0] ?? null);
  }
  async function remove(id: string) {
    if (deleting.current.has(id)) return false;
    deleting.current.add(id);
    try {
      if (!await flush()) return false;
      await deleteBoard(workspace, id);
      window.dispatchEvent(new CustomEvent("research-board-deleted", { detail: { workspace, boardId: id } }));
      assign(current.current.filter(b => b.id !== id)); dirty.current.delete(id);
      const remaining = openRef.current.filter(item => item !== id);
      setOpenIds(remaining);
      const fallback = remaining[0] ?? null;
      if (lastBoard.current === id) remember(fallback);
      if (activeRef.current === id) select(fallback);
      return true;
    } catch (e) { setError(String(e)); return false; }
    finally { deleting.current.delete(id); }
  }
  const visibleBoards = visibleResearchBoards(boards.filter(board => !deleting.current.has(board.id)));
  const templates = boards.find(board => board.kind === "references");
  return { getBoards: () => current.current.filter(board => !deleting.current.has(board.id)), getActive: () => activeRef.current, boards, visibleBoards, templates, active, select, current: boards.find(b => b.id === active), openIds, open, reorder, restore, create, createFromTemplate, update, patch, close, remove, flush, ready, error, setError, dirtyPaths: () => current.current.filter(b => dirty.current.has(b.id)).map(b => `research:${b.id}`), revision };
}
