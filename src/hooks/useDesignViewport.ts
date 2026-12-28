import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { fitFrames, zoomAt } from "../services/designs/viewport";
import type { DesignNode } from "../services/designs/model";
import type { DesignView } from "./useDesignDocuments";
export function useDesignViewport(id: string, views: Map<string, DesignView>, nodes: DesignNode[], draft?: DesignNode) {
  const canvas = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<DesignView>(() => views.get(id) ?? { x: 64, y: 64, zoom: 0.5, selected: [] });
  const latest = useRef(view); latest.current = view;
  const initialFit = useRef(!views.has(id));
  function update(next: DesignView) { initialFit.current = false; latest.current = next; views.set(id, next); setView(next); }
  const updateRef = useRef(update); updateRef.current = update;
  const drag = useRef<{ pointer: number; x: number; y: number; start: DesignView } | null>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!initialFit.current || !element || !nodes.some(node => !node.hidden)) return;
    // A restored tab can mount before its panel has a size. Fit once when it
    // becomes visible; later edits/resizes must not overwrite the user's view.
    const observer = new ResizeObserver(initialize);
    function initialize() {
      if (initialFit.current) fit();
      if (!initialFit.current) observer.disconnect();
    }
    observer.observe(element);
    initialize();
    return () => observer.disconnect();
  }, [nodes]);
  useEffect(() => {
    const element = canvas.current!;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const current = latest.current, rect = element.getBoundingClientRect();
      updateRef.current(event.ctrlKey || event.metaKey ? { ...current, ...zoomAt(current, current.zoom * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top) } : { ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  function fit() {
    const element = canvas.current, rect = element?.getBoundingClientRect();
    if (!element || !rect || rect.width <= 0 || rect.height <= 0) return;
    const measured = new Map(Array.from(element.querySelectorAll<HTMLElement>(".design-world > [data-design-node]")).map(node => [node.dataset.designNode, node.getBoundingClientRect()]));
    const rendered = nodes.map(node => { const size = measured.get(node.id); return size ? { ...node, bounds: { ...node.bounds, width: size.width / latest.current.zoom, height: size.height / latest.current.zoom } } : node; });
    update({ ...latest.current, ...fitFrames(rendered, rect.width, rect.height) });
  }
  function zoom(factor: number) { const rect = canvas.current?.getBoundingClientRect(); if (rect) update({ ...latest.current, ...zoomAt(latest.current, latest.current.zoom * factor, rect.width / 2, rect.height / 2) }); }
  function onPointerDown(event: PointerEvent<HTMLDivElement>, force = false) {
    if (event.button !== 0 && event.button !== 1) return;
    if (!force && event.button === 0 && (event.target as HTMLElement).closest("[data-design-node]")) return;
    event.preventDefault(); event.currentTarget.focus();
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: latest.current };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) { const start = drag.current; if (start?.pointer === event.pointerId) update({ ...start.start, x: start.start.x + event.clientX - start.x, y: start.start.y + event.clientY - start.y }); }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) { if (drag.current?.pointer !== event.pointerId) return; drag.current = null; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
  function frame(node: DesignNode, selected: string[]) {
    const rect = canvas.current?.getBoundingClientRect();
    const toolbar = canvas.current?.parentElement?.querySelector('.design-toolbar')?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    return { ...fitFrames([node], rect.width, toolbar ? Math.min(rect.height, toolbar.top - rect.top) : rect.height), selected };
  }
  // Fit once per draft. Leave the saved view alone, and respect manual pans.
  useLayoutEffect(() => {
    if (!draft) return;
    const previous = latest.current;
    const preview = frame(draft, previous.selected);
    if (!preview) return;
    setView(preview);
    return () => { if (latest.current === preview) setView(previous); };
  }, [draft?.id]);
  return { canvas, view, fit, focus: (nodeId: string) => {
    const node = nodes.find(item => item.id === nodeId);
    const next = node && frame(node, [nodeId]);
    if (next) update(next);
  }, zoom, select: (selected: string[]) => update({ ...latest.current, selected }), onPointerDown, onPointerMove, onPointerUp };
}
