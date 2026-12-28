import { useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";

import { desktopScale, uiZoom } from "../services/settings/preferences";
import { updatePreferences, usePreference } from "./usePreferences";
import { useNativeShortcuts } from "./useNativeShortcuts";

export function useIdeZoom() {
  const level = usePreference("zoom");
  const pending = useRef(Promise.resolve());
  const zoom = useRef<(direction: number) => void>(() => {});
  useNativeShortcuts(action => {
    if (document.querySelector("dialog[open]")) return;
    if (action === "zoom-in") zoom.current(1);
    else if (action === "zoom-out") zoom.current(-1);
  });
  useEffect(() => {
    // Browsers already provide full-page zoom; desktop webviews need explicit handling.
    if (!isTauri()) return;
    const webview = getCurrentWebview();
    pending.current = pending.current.then(() => webview.setZoom(desktopScale(level))).catch(error => console.error("Could not zoom the IDE", error));
    zoom.current = direction => { updatePreferences({ zoom: Math.max(uiZoom.min, Math.min(uiZoom.max, level + direction)) }); };
    function onKeyDown(event: KeyboardEvent) {
      const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || event.isComposing) return;
      const zoomIn = event.key === "+" || event.key === "=" || event.code === "NumpadAdd";
      const zoomOut = event.key === "-" || event.code === "NumpadSubtract";
      if (!zoomIn && !zoomOut) return;
      // Native menu accelerators own ordinary +/-; retain keypad behavior.
      if (!event.code.startsWith("Numpad")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      zoom.current(zoomIn ? 1 : -1);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [level]);
}
