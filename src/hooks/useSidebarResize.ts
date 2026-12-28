import { useEffect, useState, type PointerEvent, type KeyboardEvent } from "react";
import { readLocalState, saveLocalState } from "../services/ideSession";
export function useSidebarResize(storageKey = "oms.ide.sidebar-width", defaultWidth = 240) {
  const [width, setWidth] = useState(() => Math.max(160, Math.min(480, Number(readLocalState(storageKey, defaultWidth)) || defaultWidth)));
  useEffect(() => { saveLocalState(storageKey, width); }, [storageKey, width]);
  const clamp = (value: number) => Math.max(160, Math.min(value, Math.min(480, window.innerWidth - 220)));
  function onPointerDown(event: PointerEvent<HTMLDivElement>) { event.currentTarget.setPointerCapture(event.pointerId); }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) { if (event.currentTarget.hasPointerCapture(event.pointerId)) setWidth(clamp(event.clientX - 44)); }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) { if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return; event.preventDefault(); setWidth(value => clamp(value + (event.key === "ArrowRight" ? 20 : -20))); }
  return { width, onPointerDown, onPointerMove, onPointerUp, onKeyDown };
}
