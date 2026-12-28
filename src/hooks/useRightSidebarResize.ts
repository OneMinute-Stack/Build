import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export function useRightSidebarResize({ temporarySplit = false, initialWidth = null, initialRestoreWidth = 440, minWidth = 240, horizontalInset = 0 }: { temporarySplit?: boolean; initialWidth?: number | null; initialRestoreWidth?: number; minWidth?: number; horizontalInset?: number } = {}) {
  const container = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [size, setSize] = useState({ expanded: initialWidth === null, sidebar: initialWidth ?? initialRestoreWidth });
  const [drag, setDrag] = useState<{ x: number; width: number; original: typeof size } | null>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setAvailable(Math.max(0, element.clientWidth - horizontalInset));
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(element);
    return () => observer.disconnect();
  }, [horizontalInset]);
  const min = Math.min(minWidth, available);
  // Let a preview share a maximized chat without overwriting its saved size.
  // A user resize during the preview supersedes the temporary width.
  const [splitSize, setSplitSize] = useState<typeof size>();
  useLayoutEffect(() => { setSplitSize(temporarySplit ? size : undefined); }, [temporarySplit]);
  const preferredWidthNow = size.expanded ? available : Math.min(available, size.sidebar);
  const width = Math.max(min, splitSize === size && preferredWidthNow >= available
    ? Math.min(size.sidebar, Math.floor(available / 2)) : preferredWidthNow);
  const full = width >= available;
  function expand() {
    // Dragging to the edge should remember the width before the drag.
    setSize({ expanded: true, sidebar: (drag?.original ?? size).sidebar });
  }
  function resize(value: number) {
    if (value >= available) expand();
    else setSize({ expanded: false, sidebar: Math.max(min, value) });
  }
  function toggleFullscreen() {
    if (!full) expand();
    else if (available > min) resize(size.sidebar < available ? size.sidebar : Math.floor(available / 2));
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    setDrag({ x: event.clientX, width, original: size });
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (drag && event.currentTarget.hasPointerCapture(event.pointerId)) resize(drag.width + drag.x - event.clientX);
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    setDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === "Home" ? min : event.key === "End" ? available : width + (event.key === "ArrowLeft" ? 20 : -20));
  }
  // Persist only completed resizes. A temporarily narrow window can clamp the
  // rendered width without changing the user's preference (null means full).
  const preferred = drag?.original ?? size;
  const preferredWidth = preferred.expanded ? null : preferred.sidebar;
  return { container, width, preferredWidth, restoreWidth: preferred.sidebar, min, available, full, toggleFullscreen, onPointerDown, onPointerMove, onPointerUp, onKeyDown, reset: expand };
}
