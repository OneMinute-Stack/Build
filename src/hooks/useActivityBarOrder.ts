import { appStorage } from "../services/appStorage.ts";
import { useRef, useState, useSyncExternalStore, type PointerEvent, type MouseEvent, type KeyboardEvent } from "react";

import { defaultOrder, type SidebarTool as Tool } from "../services/workspaceTools";
type Target = { id: Tool; after: boolean };
const storageKey = "oms.activityBarOrder";

function readOrder(): Tool[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(saved) && new Set(saved).size === saved.length && saved.every(id => defaultOrder.includes(id))) return [...saved, ...defaultOrder.filter(id => !saved.includes(id))];
  } catch { /* Use the default order when storage is unavailable. */ }
  return [...defaultOrder];
}

// The activity bar, key handler and shortcut list share the same displayed order.
let currentOrder = readOrder();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useActivityOrder() {
  return useSyncExternalStore(subscribe, () => currentOrder, () => currentOrder);
}

export function useActivityBarOrder() {
  const order = useActivityOrder();
  const [drag, setDrag] = useState<{ id: Tool; x: number; y: number } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const pending = useRef<{ id: Tool; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  function move(id: Tool, target: Target) {
    if (id === target.id) return;
    const next = order.filter(tool => tool !== id);
    next.splice(next.indexOf(target.id) + (target.after ? 1 : 0), 0, id);
    currentOrder = next;
    for (const listener of listeners) listener();
    try { appStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Reordering still works in memory. */ }
  }
  function findTarget(event: PointerEvent<HTMLDivElement>): Target | null {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-activity-id]"));
    const row = rows.find(row => event.clientY <= row.getBoundingClientRect().bottom) ?? rows[rows.length - 1];
    const id = row?.dataset.activityId as Tool | undefined;
    if (!id || id === pending.current?.id) return null;
    const rect = row.getBoundingClientRect();
    return { id, after: event.clientY > rect.top + rect.height / 2 };
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (event.button !== 0 || !event.isPrimary) return;
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-activity-id]")?.dataset.activityId as Tool | undefined;
    if (!id || !defaultOrder.includes(id)) return;
    pending.current = { id, x: event.clientX, y: event.clientY, moved: false };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = pending.current;
    if (!current || (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 5)) return;
    if (!current.moved) event.currentTarget.setPointerCapture(event.pointerId);
    current.moved = true;
    setDrag({ id: current.id, x: event.clientX, y: event.clientY });
    setTarget(findTarget(event));
  }
  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const current = pending.current;
    if (!current) return;
    const destination = commit && current.moved ? findTarget(event) : null;
    if (destination) move(current.id, destination);
    suppressClick.current = current.moved;
    pending.current = null;
    setDrag(null); setTarget(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault(); event.stopPropagation();
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && pending.current) {
      suppressClick.current = pending.current.moved;
      pending.current = null; setDrag(null); setTarget(null);
      event.preventDefault();
      return;
    }
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-activity-id]")?.dataset.activityId as Tool | undefined;
    if (!id) return;
    event.preventDefault();
    const after = event.key === "ArrowDown";
    const neighbor = order[order.indexOf(id) + (after ? 1 : -1)];
    if (neighbor) move(id, { id: neighbor, after });
  }
  return { order, drag, target, onPointerDown, onPointerMove, onPointerUp: (event: PointerEvent<HTMLDivElement>) => finish(event, true), onPointerCancel: (event: PointerEvent<HTMLDivElement>) => finish(event, false), onClickCapture, onKeyDown };
}
