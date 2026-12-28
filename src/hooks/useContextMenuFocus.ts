import { useLayoutEffect, useRef, useState, type RefObject } from "react";
export function useContextMenuFocus(x: number, y: number, close: () => void, anchor?: RefObject<HTMLElement | null>, boundarySelector?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const closeRef = useRef(close); closeRef.current = close;
  useLayoutEffect(() => {
    const node = ref.current!;
    const boundary = boundarySelector ? anchor?.current?.closest(boundarySelector) : null;
    const bounds = boundary?.getBoundingClientRect();
    const left = Math.max(0, bounds?.left ?? 0) + 8;
    const top = Math.max(0, bounds?.top ?? 0) + 8;
    const right = Math.min(innerWidth, bounds ? bounds.left + boundary!.clientWidth : innerWidth) - 8;
    const bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight) - 8;
    if (bounds) {
      node.style.maxWidth = `${Math.max(0, right - left)}px`;
      node.style.maxHeight = `min(400px, ${Math.max(0, bottom - top)}px)`;
    }
    const reposition = () => setPosition({ left: Math.max(left, Math.min(x, right - node.offsetWidth)), top: Math.max(top, Math.min(y, bottom - node.offsetHeight)) });
    reposition();
    // Model catalogs can grow after the menu opens. Keep the resized menu in view.
    const observer = new ResizeObserver(reposition);
    observer.observe(node);
    // Leave focus on the opener until the user navigates into the menu.
    const keyboard = (event: KeyboardEvent) => {
      if (node.contains(event.target as Node) || node.querySelector('[role="menu"]') || event.isComposing) return;
      const menu = node.matches('[role="menu"],[role="listbox"]');
      if (event.key === "Escape" || (menu && event.key === "Tab")) {
        event.stopPropagation();
        if (event.key === "Escape") event.preventDefault();
        closeRef.current();
        return;
      }
      if (!menu || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const items = node.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
      items[event.key === "ArrowUp" || event.key === "End" ? items.length - 1 : 0]?.focus();
    };
    const outside = (event: PointerEvent) => { if (!node.contains(event.target as Node) && !anchor?.current?.contains(event.target as Node)) closeRef.current(); };
    const dismiss = () => closeRef.current();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keyboard, true);
    window.addEventListener("resize", dismiss);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keyboard, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [x, y, boundarySelector]);
  return { ref, position };
}
