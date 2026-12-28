import { useEffect, type RefObject } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { groupCanvasContents } from "../services/canvasGrouping";

export function useCanvasGrouping(host: RefObject<HTMLDivElement | null>, api: RefObject<ExcalidrawImperativeAPI | null>) {
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    function keydown(event: KeyboardEvent) {
      const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
      if (!modifier || !event.altKey || event.shiftKey || event.code !== "KeyG" || event.isComposing || !api.current) return;
      if ((event.target as HTMLElement).closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault(); event.stopPropagation();
      groupCanvasContents(api.current);
    }
    node.addEventListener("keydown", keydown, true);
    return () => node.removeEventListener("keydown", keydown, true);
  }, [host, api]);
}
