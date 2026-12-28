import { useLayoutEffect, useState, type RefObject } from "react";
import type { BoundsPreview } from "../components/designs/DesignLayer";

export function useDesignSelectionBounds(canvas: RefObject<HTMLDivElement | null>, id: string | undefined, revision: number, preview: BoundsPreview, zoom: number, x: number, y: number) {
  const [bounds, setBounds] = useState<{ id: string; left: number; bottom: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    let observer: ResizeObserver | undefined;
    function connect() {
    const surface = canvas.current;
    const element = id && Array.from(surface?.querySelectorAll<HTMLElement>("[data-design-node]") ?? []).find(element => element.dataset.designNode === id);
    if (!surface || !element) { setBounds(null); return; }
    function measure() {
      const rect = (element as HTMLElement).getBoundingClientRect(), origin = surface!.getBoundingClientRect();
      const next = { id: id!, left: rect.left - origin.left + rect.width / 2, bottom: rect.bottom - origin.top, width: Number((rect.width / zoom).toFixed(2)), height: Number((rect.height / zoom).toFixed(2)) };
      setBounds(current => current && Object.keys(next).every(key => current[key as keyof typeof next] === next[key as keyof typeof next]) ? current : next);
    }
    measure();
    observer = new ResizeObserver(measure);
    observer.observe(element); observer.observe(surface);
    }
    const frame = canvas.current ? (connect(), null) : requestAnimationFrame(connect);
    return () => { if (frame !== null) cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [canvas, id, revision, preview, zoom, x, y]);
  return bounds?.id === id ? bounds : null;
}
