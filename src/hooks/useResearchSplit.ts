import { useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
const clamp = (value: number) => Math.min(75, Math.max(25, value));
export function useResearchSplit(initial: number, onCommit: (value: number) => void) {
  const container = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(clamp(initial));
  const latest = useRef(split);
  function change(value: number) { latest.current = clamp(value); setSplit(latest.current); }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.releasePointerCapture(event.pointerId); onCommit(latest.current);
  }
  return { container, split, separator: {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const rect = container.current?.getBoundingClientRect();
      if (rect?.width) change((event.clientX - rect.left) / rect.width * 100);
    },
    onPointerUp: end, onPointerCancel: end,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); change(event.key === "Home" ? 25 : event.key === "End" ? 75 : latest.current + (event.key === "ArrowLeft" ? -2 : 2)); onCommit(latest.current);
    },
  } };
}
