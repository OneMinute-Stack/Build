import { useEffect, useRef, useState, type PointerEvent, type MouseEvent } from "react";

export function overCodingChat(x: number, y: number) {
  return !!document.elementFromPoint(x, y)?.closest("#workspace-right-sidebar .workspace-chat");
}

function canReorder(tab: HTMLElement) {
  const kind = tab.dataset.tabKind;
  return kind === "file" || kind === "image" || kind === "video" || kind === "browser";
}

type Drag = { path: string; x: number; y: number };
type Pending = Drag & { pointerId: number; source: "explorer" | "tab" };
type Drop = { before: string | null; x?: number };

export function useFileTabDrag(open: ((path: string, before: string | null) => void) | undefined, disabled: boolean, reorder?: (path: string, before: string | null) => void, attach?: (path: string) => void) {
  const tabBar = useRef<HTMLDivElement>(null);
  const editorArea = useRef<HTMLElement>(null);
  const pending = useRef<Pending | null>(null);
  const capture = useRef<HTMLElement | null>(null);
  const moved = useRef(false);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [drop, setDrop] = useState<Drop | "chat" | null>(null);
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const cancel = () => reset();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); reset(); } };
    document.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => { document.removeEventListener("keydown", escape, true); window.removeEventListener("blur", cancel); };
  }, [dragging]);

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    suppressClick.current = false;
    if (disabled || event.button !== 0 || !event.isPrimary) return;
    const tabButton = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    const tab = tabButton?.closest<HTMLElement>('[data-tab-path]');
    if (tab && reorder && canReorder(tab)) {
      pending.current = { path: tab.dataset.tabPath!, x: event.clientX, y: event.clientY, pointerId: event.pointerId, source: "tab" };
      moved.current = false;
      return;
    }
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="treeitem"]');
    if (event.shiftKey || !row?.dataset.path || row.hasAttribute("aria-expanded") || row.disabled) return;
    pending.current = { path: row.dataset.path, x: event.clientX, y: event.clientY, pointerId: event.pointerId, source: "explorer" };
    moved.current = false;
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const start = pending.current;
    if (!start || start.pointerId !== event.pointerId || disabled) return;
    if (!moved.current && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
    if (!moved.current) { event.currentTarget.setPointerCapture(event.pointerId); capture.current = event.currentTarget; }
    event.preventDefault();
    moved.current = true;
    setDrag({ path: start.path, x: event.clientX, y: event.clientY });
    setDrop(findDrop(event));
  }
  function findDrop(event: PointerEvent<HTMLElement>): Drop | "chat" | null {
    if (attach && overCodingChat(event.clientX, event.clientY)) return "chat";
    const bar = tabBar.current;
    const bounds = bar?.getBoundingClientRect();
    let next: Drop | null = null;
    if (bar && bounds && event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
      const tabs = Array.from(bar.querySelectorAll<HTMLElement>('[data-tab-path]')).filter(tab => pending.current?.source !== "tab" || canReorder(tab));
      if (event.clientX < bounds.left + 24) bar.scrollLeft -= 12;
      if (event.clientX > bounds.right - 24) bar.scrollLeft += 12;
      const before = tabs.find(tab => { const rect = tab.getBoundingClientRect(); return event.clientX < rect.left + rect.width / 2; });
      const edge = before?.getBoundingClientRect().left ?? tabs[tabs.length - 1]?.getBoundingClientRect().right ?? bounds.left;
      next = { before: before?.dataset.tabPath ?? null, x: edge - bounds.left + bar.scrollLeft };
    } else if (pending.current?.source !== "tab") {
      const editorBounds = editorArea.current?.getBoundingClientRect();
      if (editorBounds && event.clientX >= editorBounds.left && event.clientX <= editorBounds.right && event.clientY >= editorBounds.top && event.clientY <= editorBounds.bottom) next = { before: null };
    }
    return next;
  }
  function finish(event: PointerEvent<HTMLElement>, commit: boolean) {
    if (!pending.current || pending.current.pointerId !== event.pointerId) return;
    const destination = commit && !disabled && moved.current ? findDrop(event) : null;
    if (destination === "chat") attach?.(pending.current.path);
    else if (destination) {
      const apply = pending.current.source === "tab" ? reorder : open;
      apply?.(pending.current.path, destination.before);
    }
    reset();
  }
  function reset() {
    const pointerId = pending.current?.pointerId;
    suppressClick.current = moved.current;
    pending.current = null;
    moved.current = false;
    setDrag(null); setDrop(null);
    if (pointerId !== undefined && capture.current?.hasPointerCapture(pointerId)) capture.current.releasePointerCapture(pointerId);
    capture.current = null;
  }
  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault(); event.stopPropagation();
  }
  return { tabBar, editorArea, drag, drop: drop === "chat" ? null : drop, chatDrop: drop === "chat", onPointerDown, onPointerMove, onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, true), onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, false), onClickCapture };
}
