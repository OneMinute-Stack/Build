import { instantiateDesignTree } from "../services/designs/componentInsertion";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { DesignDocument, DesignNode, DesignOperation } from "../services/designs/model";
import { isGroupNode, isLocked, locateNode } from "../services/designs/tree";
import { canvasPoint, createPlacedNode, placementAppearance, placementBounds, placementSize, type PlacementTool, type Point } from "../services/designs/placement";
import { useBrandVariables } from "./useBrandVariables";
import type { useDesignViewport } from "./useDesignViewport";
type Destination = { parent: DesignNode | null; ancestors: DesignNode[]; origin: Point; previewOrigin?: Point; index?: number };
export function useDesignPlacement(workspace: string, design: DesignDocument, viewport: ReturnType<typeof useDesignViewport>, apply: (operation: DesignOperation) => boolean) {
  const { variables } = useBrandVariables(workspace);
  const [tool, setTool] = useState<PlacementTool | null>(null);
  const [preview, setPreview] = useState<DesignNode | null>(null);
  const [editText, setEditText] = useState<string | null>(null);
  const drag = useRef<{ pointer: number; start: Point; client: Point; destination: Destination; revision: number } | null>(null);
  function cancel() { drag.current = null; setTool(null); setPreview(null); }
  useEffect(() => { window.addEventListener("blur", cancel); return () => window.removeEventListener("blur", cancel); }, []);
  function begin(next: PlacementTool) { cancel(); setEditText(null); setTool(next); }
  function point(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return canvasPoint({ x: event.clientX, y: event.clientY }, { x: rect.left, y: rect.top }, viewport.view);
  }
  function destination(event: PointerEvent<HTMLDivElement>): Destination {
    const hit = window.document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-design-node]");
    const item = hit?.dataset.designNode ? locateNode(design.nodes, hit.dataset.designNode) : null;
    const path = item ? [...item.ancestors, item.node] : [];
    const parent = tool?.preset ? null : [...path].reverse().find(node => node.kind === "frame" && !isGroupNode(node) && !isLocked(locateNode(design.nodes, node.id)!)) ?? null;
    if (!parent) return { parent: null, ancestors: [], origin: { x: 0, y: 0 } };
    const element = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-design-node]")].find(element => element.dataset.designNode === parent.id)!;
    const bounds = element.getBoundingClientRect(), canvas = event.currentTarget.getBoundingClientRect();
    let index: number | undefined;
    if (parent.layout.mode !== "free") {
      const axis = parent.layout.mode === "horizontal" ? "x" : "y", coordinate = axis === "x" ? event.clientX : event.clientY;
      index = parent.children.length;
      for (const child of element.querySelectorAll<HTMLElement>(":scope > [data-design-node]")) {
        const rect = child.getBoundingClientRect();
        if (coordinate < (axis === "x" ? rect.left + rect.width / 2 : rect.top + rect.height / 2)) { index = parent.children.findIndex(node => node.id === child.dataset.designNode); break; }
      }
    }
    let previewOrigin: Point | undefined;
    if (index !== undefined) {
      const children = [...element.querySelectorAll<HTMLElement>(":scope > [data-design-node]")];
      const next = children.find(child => parent.children.findIndex(node => node.id === child.dataset.designNode) === index);
      const previous = children[children.length - 1]?.getBoundingClientRect();
      const rect = next?.getBoundingClientRect();
      const horizontal = parent.layout.mode === "horizontal", scale = viewport.view.zoom;
      const computed = getComputedStyle(element);
      previewOrigin = canvasPoint({
        x: rect?.left ?? (horizontal && previous ? previous.right + parent.layout.gap * scale : bounds.left + (parseFloat(computed.paddingLeft) + parseFloat(computed.borderLeftWidth)) * scale),
        y: rect?.top ?? (!horizontal && previous ? previous.bottom + parent.layout.gap * scale : bounds.top + (parseFloat(computed.paddingTop) + parseFloat(computed.borderTopWidth)) * scale),
      }, { x: canvas.left, y: canvas.top }, viewport.view);
    }
    return { parent, previewOrigin, ancestors: [...locateNode(design.nodes, parent.id)!.ancestors, parent], origin: canvasPoint({ x: bounds.left, y: bounds.top }, { x: canvas.left, y: canvas.top }, viewport.view), index };
  }
  function makePreview(bounds: DesignNode["bounds"], target: Destination) {
    const css = getComputedStyle(viewport.canvas.current!);
    return createPlacedNode("placement-preview", tool!, target.previewOrigin ? { ...bounds, ...target.previewOrigin } : bounds, placementAppearance(tool!, target.ancestors, variables, { background: css.getPropertyValue("--ws-bg").trim(), foreground: css.getPropertyValue("--ws-text").trim(), surface: css.getPropertyValue("--ws-border").trim() }));
  }
  function boundsAt(event: PointerEvent<HTMLDivElement>) {
    const current = point(event), start = drag.current;
    const moved = start && Math.hypot(event.clientX - start.client.x, event.clientY - start.client.y) >= 3;
    return moved && !tool?.preset && !tool?.template ? placementBounds(start.start, current, event.shiftKey) : { ...(start?.start ?? current), ...placementSize(tool!) };
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!tool || event.button !== 0) return false;
    event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
    const target = destination(event), start = point(event);
    drag.current = { pointer: event.pointerId, start, client: { x: event.clientX, y: event.clientY }, destination: target, revision: design.revision };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPreview(makePreview({ ...start, ...placementSize(tool) }, target));
    return true;
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!tool) return false;
    setPreview(makePreview(boundsAt(event), drag.current?.destination ?? destination(event)));
    return true;
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!tool || !start || start.pointer !== event.pointerId) return false;
    if (start.revision !== design.revision) { cancel(); return true; }
    const node = instantiateDesignTree(makePreview(boundsAt(event), start.destination), crypto.randomUUID());
    if (tool.template && start.destination.parent && !tool.template.appearanceMode) delete node.appearanceMode;
    node.bounds.x -= start.destination.origin.x; node.bounds.y -= start.destination.origin.y;
    const success = apply({ type: "paste", nodes: [node], parentId: start.destination.parent?.id ?? null, index: start.destination.index });
    cancel();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (success) { viewport.select([node.id]); if (node.kind === "text") setEditText(node.id); }
    return true;
  }
  return { tool, preview, editText, begin, cancel, onPointerDown, onPointerMove, onPointerUp, clearPreview: () => { if (!drag.current) setPreview(null); } };
}
