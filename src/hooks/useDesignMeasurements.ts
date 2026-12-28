import { useLayoutEffect, useState, type RefObject } from "react";
export function useDesignMeasurements(canvas: RefObject<HTMLDivElement | null>, id: string | undefined, revision: number, zoom: number) {
  const [size, setSize] = useState<{ id: string; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!id) return;
    const element = Array.from(canvas.current?.querySelectorAll<HTMLElement>("[data-design-node]") ?? []).find(element => element.dataset.designNode === id);
    if (!element) return;
    function measure() {
      const rect = element!.getBoundingClientRect();
      const width = Math.round(rect.width / zoom * 100) / 100, height = Math.round(rect.height / zoom * 100) / 100;
      setSize(current => current && current.id === id && current.width === width && current.height === height ? current : { id: id!, width, height });
    }
    measure(); const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, [canvas, id, revision, zoom]);
  return size?.id === id ? size : null;
}
