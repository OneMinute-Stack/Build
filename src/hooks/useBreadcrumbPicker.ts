import { useEffect, useRef, useState } from "react";

export function useBreadcrumbPicker() {
  const host = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [picker, setPicker] = useState<{ path: string; parent: string; left: number } | null>(null);
  function close(restoreFocus = false) {
    setPicker(null);
    if (restoreFocus) trigger.current?.focus();
  }
  function toggle(path: string, button: HTMLButtonElement) {
    trigger.current = button;
    const bounds = host.current!.getBoundingClientRect();
    const left = Math.max(0, Math.min(button.getBoundingClientRect().left - bounds.left, bounds.width - 320));
    setPicker(current => current?.path === path ? null : { path, parent: path.split("/").slice(0, -1).join("/"), left });
  }
  useEffect(() => {
    if (!picker) return;
    function pointer(event: PointerEvent) {
      if (!host.current?.contains(event.target as Node)) setPicker(null);
    }
    function focus(event: FocusEvent) {
      if (!host.current?.contains(event.target as Node)) setPicker(null);
    }
    function keyboard(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setPicker(null); trigger.current?.focus(); }
    }
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", keyboard, true);
    return () => { document.removeEventListener("pointerdown", pointer, true); document.removeEventListener("focusin", focus); document.removeEventListener("keydown", keyboard, true); };
  }, [picker]);
  return { host, picker, toggle, close };
}
