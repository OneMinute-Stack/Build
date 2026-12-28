import { useEffect, useRef } from "react";

// An inline field can be dismissed before the user ever focuses it. Once
// focused, its own blur and keyboard handlers take over.
export function useInlineEditDismiss<T extends HTMLElement>(open: boolean, dismiss: () => void) {
  const ref = useRef<T>(null);
  const latest = useRef(dismiss);
  latest.current = dismiss;
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent | KeyboardEvent) {
      const field = ref.current;
      if (!field || field.contains(document.activeElement) || field.contains(event.target as Node)) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
      }
      latest.current();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", outside, true);
    };
  }, [open]);
  return ref;
}
