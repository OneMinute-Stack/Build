import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useNativeShortcuts } from "./useNativeShortcuts";

export function useHomeShortcuts({ open, create, clone, enabled }: {
  open: () => void;
  create: () => void;
  clone: () => void;
  enabled: boolean;
}) {
  useNativeShortcuts(action => {
    if (action !== "open" || !enabled || document.querySelector("dialog[open]")) return;
    if (document.activeElement?.closest("input, textarea, select, [contenteditable='true']")) return;
    open();
  });
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const action = key === "o" && !event.shiftKey ? open
        : key === "n" && !event.shiftKey ? create
        : key === "g" && event.shiftKey ? clone : null;
      if (!action || (isTauri() && key === "o")) return;
      event.preventDefault();
      if (!enabled || event.repeat || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
      action();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, create, clone, enabled]);
}
