import { useLayoutEffect, useRef, useState } from "react";
export function useComponentPreviewScale(width: number, height: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setScale(Math.max(0, Math.min(1, element.clientWidth / width, element.clientHeight / height)));
    const observer = new ResizeObserver(update); observer.observe(element); update();
    return () => observer.disconnect();
  }, [width, height]);
  return { ref, scale };
}
