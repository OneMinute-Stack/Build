import { useState, type PointerEvent, type KeyboardEvent } from "react";

export function useTerminalResize() {
  const [height, setHeight] = useState(240);
  const [expanded, setExpanded] = useState(false);
  const clamp = (value: number) => Math.max(100, Math.min(value, window.innerHeight * 0.7));
  function onPointerDown(event: PointerEvent<HTMLDivElement>) { event.currentTarget.setPointerCapture(event.pointerId); }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      const bottom = event.currentTarget.parentElement!.getBoundingClientRect().bottom;
      setExpanded(false); setHeight(clamp(bottom - event.clientY));
    }
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault(); setExpanded(false); setHeight(value => clamp(value + (event.key === "ArrowUp" ? 20 : -20)));
  }
  return { height: expanded ? window.innerHeight * 0.7 : height, expanded, toggleExpanded: () => setExpanded(value => !value), onPointerDown, onPointerMove, onPointerUp, onKeyDown };
}
