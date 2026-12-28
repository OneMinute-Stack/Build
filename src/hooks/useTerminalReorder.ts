import { useRef, useState, type PointerEvent, type MouseEvent } from "react";

type DropTarget = { id: string; after: boolean };

export function useTerminalReorder(reorder: (id: string, targetId: string, after: boolean) => void) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);

  function onPointerDown(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || !event.isPrimary) return;
    suppressClick.current = false;
    drag.current = { id, x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current) return;
    if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 5) return;
    current.moved = true;
    setDragging(current.id);
    setPointer({ x: event.clientX, y: event.clientY });
    const bounds = list.current?.getBoundingClientRect();
    if (!bounds || event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      setTarget(null);
      return;
    }
    const rows = Array.from(list.current!.querySelectorAll<HTMLElement>("[data-terminal-id]"));
    const row = rows.find(row => event.clientY <= row.getBoundingClientRect().bottom) ?? rows[rows.length - 1];
    if (!row || row.dataset.terminalId === current.id) { setTarget(null); return; }
    const rect = row.getBoundingClientRect();
    setTarget({ id: row.dataset.terminalId!, after: event.clientY > rect.top + rect.height / 2 });
    if (event.clientY < bounds.top + 24) list.current!.scrollTop -= 8;
    if (event.clientY > bounds.bottom - 24) list.current!.scrollTop += 8;
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const current = drag.current;
    if (!current) return;
    suppressClick.current = current.moved;
    if (commit && current.moved && target) reorder(current.id, target.id, target.after);
    drag.current = null;
    setDragging(null);
    setTarget(null);
    setPointer(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return { list, dragging, target, pointer, onPointerDown, onPointerMove, onPointerUp: (event: PointerEvent<HTMLButtonElement>) => finish(event, true), onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => finish(event, false), onClickCapture };
}
