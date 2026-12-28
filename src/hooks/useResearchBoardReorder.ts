import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

type Target = { id: string; after: boolean };
export function useResearchBoardReorder(ids: string[], reorder: (id: string, targetId: string, after: boolean) => void) {
  const pending = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  function destination(event: PointerEvent<HTMLDivElement>): Target | null {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-board-row]")];
    const row = rows.find(item => event.clientY <= item.getBoundingClientRect().bottom) ?? rows[rows.length - 1];
    if (!row || row.dataset.boardRow === pending.current?.id) return null;
    const rect = row.getBoundingClientRect();
    return { id: row.dataset.boardRow!, after: event.clientY > rect.top + rect.height / 2 };
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (event.button !== 0 || !event.isPrimary) return;
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-board-id]")?.dataset.boardId;
    if (id) pending.current = { id, x: event.clientX, y: event.clientY, moved: false };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = pending.current;
    if (!current || (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 5)) return;
    if (!current.moved) event.currentTarget.setPointerCapture(event.pointerId);
    current.moved = true; setDragging(current.id); setTarget(destination(event));
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientY < bounds.top + 24) event.currentTarget.scrollTop -= 8;
    if (event.clientY > bounds.bottom - 24) event.currentTarget.scrollTop += 8;
  }
  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const current = pending.current;
    if (!current) return;
    const drop = commit && current.moved ? destination(event) : null;
    if (drop) reorder(current.id, drop.id, drop.after);
    suppressClick.current = current.moved;
    pending.current = null; setDragging(null); setTarget(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false; event.preventDefault(); event.stopPropagation();
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && pending.current) {
      suppressClick.current = pending.current.moved;
      pending.current = null; setDragging(null); setTarget(null); event.preventDefault(); event.stopPropagation(); return;
    }
    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-board-id]")?.dataset.boardId;
    if (!id) return;
    event.preventDefault(); event.stopPropagation();
    const after = event.key === "ArrowDown", neighbor = ids[ids.indexOf(id) + (after ? 1 : -1)];
    if (neighbor) reorder(id, neighbor, after);
  }
  return { dragging, target, onPointerDown, onPointerMove, onPointerUp: (event: PointerEvent<HTMLDivElement>) => finish(event, true), onPointerCancel: (event: PointerEvent<HTMLDivElement>) => finish(event, false), onClickCapture, onKeyDown };
}
