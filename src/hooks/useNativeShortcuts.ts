import { useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
export type AppShortcut = `page-${1 | 2 | 3 | 4 | 5 | 6 | 7}` | "open" | "close-tab" | "previous-tab" | "next-tab" | "search" | "profile" | "command-palette" | "sidebar" | "terminal" | "zoom-in" | "zoom-out" | "browser-reload" | "browser-new-tab";

export function useNativeShortcuts(handler: (action: AppShortcut) => void) {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisten = getCurrentWebview().listen<AppShortcut>("app-shortcut", event => {
      if (!disposed) current.current(event.payload);
    }).catch(error => { console.error("Could not listen for application shortcuts", error); return () => {}; });
    return () => { disposed = true; void unlisten.then(stop => stop()).catch(console.error); };
  }, []);
}

export function useNativeShortcutContext() {
  useEffect(() => {
    if (!isTauri() || /Mac|iPhone|iPad/.test(navigator.platform)) return;
    let last: boolean | undefined;
    let pending = Promise.resolve();
    function sync() {
      const terminal = document.hasFocus() && !!document.activeElement?.closest(".terminal-surface");
      if (terminal === last) return;
      last = terminal;
      pending = pending.then(() => invoke<void>("shortcut_context", { terminal })).catch(console.error);
    }
    sync();
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    return () => {
      document.removeEventListener("focusin", sync); document.removeEventListener("focusout", sync);
      window.removeEventListener("focus", sync); window.removeEventListener("blur", sync);
    };
  }, []);
}
