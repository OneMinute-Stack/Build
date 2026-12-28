import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { nextTabShortcut, previousTabShortcut, shortcutValue } from "../services/settings/shortcuts";
import { adjacentTabIndex } from "../services/tabNavigation";
import { useNativeShortcuts } from "./useNativeShortcuts";

export function useTabNavigation(tabs: readonly { id: string }[], active: string | null, select: (id: string) => void, enabled: boolean) {
  const selected = useRef<HTMLDivElement>(null);
  const reveal = useRef<"focus" | "scroll" | null>(null);
  useLayoutEffect(() => {
    if (!reveal.current) return;
    if (reveal.current === "focus") selected.current?.querySelector<HTMLButtonElement>('[role="tab"]')?.focus({ preventScroll: true });
    reveal.current = null;
    selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  function move(step: -1 | 1) {
    if (!enabled || document.hidden || document.querySelector("dialog[open], [data-recording-shortcut]")) return;
    const index = tabs.findIndex(tab => tab.id === active);
    const next = adjacentTabIndex(index, tabs.length, step);
    if (next < 0 || next === index) return;
    reveal.current = selected.current?.contains(document.activeElement) ? "focus" : "scroll";
    select(tabs[next].id);
  }
  useNativeShortcuts(action => {
    if (action === "previous-tab") move(-1);
    if (action === "next-tab") move(1);
  });
  const moveFromKey = useEffectEvent(move);
  useEffect(() => {
    // Desktop accelerators also reach us when a child browser webview owns focus.
    if (!enabled || isTauri()) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    function keydown(event: KeyboardEvent) {
      if (!event.altKey || (event.ctrlKey && (event.target as Element).closest?.(".terminal-surface"))) return;
      const value = shortcutValue(event, mac);
      if (value !== previousTabShortcut && value !== nextTabShortcut) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) moveFromKey(value === previousTabShortcut ? -1 : 1);
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [enabled]);
  return selected;
}
