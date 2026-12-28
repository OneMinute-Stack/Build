import { useModelOrbit } from "./useModelOrbit";
import { scalesComponentContents, scaleDesignContents } from "../services/designs/scaling";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { DesignDocument, DesignModel, DesignNode, DesignOperation } from "../services/designs/model";
import { canvasSelectionTarget, isLocked, locateNode, selectedRoots } from "../services/designs/tree";
import type { useDesignViewport } from "./useDesignViewport";
import type { BoundsPreview } from "../components/designs/DesignLayer";
type Gesture = { orbit?: { host: HTMLElement; id: string; model: DesignModel; size: number }; pointer: number; x: number; y: number; document: DesignDocument; items: { id: string; bounds: DesignNode["bounds"] }[]; handle: string | null; preview: BoundsPreview; moved: boolean };
export function useDesignGestures(workspace: string, document: DesignDocument, viewport: ReturnType<typeof useDesignViewport>, onApply: (operation: DesignOperation) => boolean, hand: boolean) {
  const orbit = useModelOrbit(workspace, document, onApply);
  const gesture = useRef<Gesture | null>(null), latest = useRef(document); latest.current = document;
  const [preview, setPreview] = useState<BoundsPreview>({});
  const animation = useRef<number | null>(null);
  const space = useRef(false);
  function cancel() { orbit.cancel(); gesture.current = null; if (animation.current !== null) cancelAnimationFrame(animation.current); animation.current = null; setPreview({}); }
  useEffect(() => { const reset = () => { space.current = false; cancel(); }; window.addEventListener("blur", reset); return () => { window.removeEventListener("blur", reset); if (animation.current !== null) cancelAnimationFrame(animation.current); }; }, []);
  function select(id: string, additive: boolean) {
    const selected = viewport.view.selected;
    viewport.select(additive ? selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id] : [id]);
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("textarea,input,select")) return;
    if (hand || space.current || event.button === 1) { viewport.onPointerDown(event, true); return; }
    if (event.button !== 0) return;
    const element = target.closest<HTMLElement>("[data-design-node]");
    if (!element) { if (!event.shiftKey) viewport.select([]); viewport.onPointerDown(event); return; }
    const handle = target.closest<HTMLElement>("[data-resize]")?.dataset.resize ?? null;
    const id = canvasSelectionTarget(document, element.dataset.designNode!, viewport.view.selected, !!handle || event.metaKey || event.ctrlKey), item = locateNode(document.nodes, id);
    if (!item || isLocked(item)) return;
    event.preventDefault(); event.currentTarget.focus();
    let ids = viewport.view.selected;
    if (event.shiftKey) { select(id, true); return; }
    if (item.node.model3d && !handle && !event.metaKey && !event.ctrlKey) {
      const host = element.querySelector<HTMLElement>(":scope > .design-model");
      if (!host) return;
      const { width, height } = host.getBoundingClientRect();
      const target = { host, id, model: item.node.model3d, size: Math.min(width, height) };
      gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, document, items: [], handle, preview: {}, moved: false, orbit: target };
      element.setPointerCapture(event.pointerId);
      return;
    }
    if (!ids.includes(id)) { ids = [id]; viewport.select(ids); }
    const roots = selectedRoots(document, ids).filter(item => !isLocked(item));
    if (!handle && roots.some(item => item.parent && item.parent.layout.mode !== "free")) return;
    const items = roots.map(item => {
      // Measure rendered sizes for hug/fill layers before converting a resize to fixed.
      const element = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-design-node]")).find(element => element.dataset.designNode === item.node.id);
      const rect = element?.getBoundingClientRect();
      return { id: item.node.id, bounds: { ...item.node.bounds, ...(rect ? { width: item.node.layout.width === "fixed" ? item.node.bounds.width : Math.round(rect.width / viewport.view.zoom * 100) / 100, height: item.node.layout.height === "fixed" ? item.node.bounds.height : Math.round(rect.height / viewport.view.zoom * 100) / 100 } : {}) } };
    });
    // Auto-layout positions are not editable; resize those layers from their bottom-right handle.
    if (handle && item.parent?.layout.mode !== "free" && item.parent && handle !== "se") return;
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, document, items, handle, preview: {}, moved: false };
    element.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    viewport.onPointerMove(event);
    const current = gesture.current; if (!current || current.pointer !== event.pointerId) return;
    const dx = (event.clientX - current.x) / viewport.view.zoom, dy = (event.clientY - current.y) / viewport.view.zoom;
    if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3) return;
    current.moved = true;
    if (current.orbit) {
      if (current.document !== latest.current) return cancel();
      const { host, id, model, size } = current.orbit;
      orbit.move(host, id, model, size, event.clientX - current.x, event.clientY - current.y);
      return;
    }
    const first = current.items[0]?.bounds;
    const deltaX = first ? Math.round(first.x + dx) - first.x : Math.round(dx), deltaY = first ? Math.round(first.y + dy) - first.y : Math.round(dy);
    const next: BoundsPreview = {};
    for (const item of current.items) {
      const b = item.bounds, bounds: BoundsPreview[string] = { ...b };
      if (!current.handle) { bounds.x += deltaX; bounds.y += deltaY; }
      else {
        const west = current.handle.includes("w"), north = current.handle.includes("n");
        bounds.width = Math.max(1, Math.round(b.width + (west ? -dx : dx))); bounds.height = Math.max(1, Math.round(b.height + (north ? -dy : dy)));
        const node = locateNode(current.document.nodes, item.id)?.node;
        if (node && scalesComponentContents(node)) {
          const sx = bounds.width / b.width, sy = bounds.height / b.height;
          const factor = Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy;
          bounds.width = Math.max(1, b.width * factor);
          bounds.height = Math.max(1, b.height * factor);
          bounds.contentsScale = factor;
          bounds.scaledNode = structuredClone(node);
          scaleDesignContents(bounds.scaledNode, factor);
        } else if (node?.kind === "text") {
          const fontSize = node.typography?.fontSize ?? 24;
          const sx = bounds.width / b.width, sy = bounds.height / b.height;
          const scale = Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy;
          bounds.fontSize = Math.min(1000, Math.max(1, fontSize * scale));
          bounds.width = Math.max(1, b.width * bounds.fontSize / fontSize);
          bounds.height = Math.max(1, b.height * bounds.fontSize / fontSize);
        }
        if (west) bounds.x = b.x + b.width - bounds.width; if (north) bounds.y = b.y + b.height - bounds.height;
      }
      next[item.id] = bounds;
    }
    current.preview = next;
    if (animation.current === null) animation.current = requestAnimationFrame(() => { animation.current = null; if (gesture.current) setPreview(gesture.current.preview); });
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    viewport.onPointerUp(event);
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (current.orbit) {
      gesture.current = null;
      if (current.moved) orbit.finish();
      return;
    }
    if (current.moved && current.document === latest.current) {
      if (current.handle) onApply({ type: "transform", items: current.items.map(item => ({ id: item.id, bounds: { x: current.preview[item.id].x, y: current.preview[item.id].y, width: current.preview[item.id].width, height: current.preview[item.id].height }, fontSize: current.preview[item.id].fontSize, contentsScale: current.preview[item.id].contentsScale })) });
      else if (current.items.length) { const first = current.items[0], next = current.preview[first.id]; onApply({ type: "move", ids: current.items.map(item => item.id), dx: next.x - first.bounds.x, dy: next.y - first.bounds.y }); }
    }
    cancel(); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function onPointerCancel(event: PointerEvent<HTMLDivElement>) { viewport.onPointerUp(event); if (gesture.current?.pointer === event.pointerId) cancel(); }
  return { modelStatus: orbit.status, preview, select, cancel, space, onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
}
