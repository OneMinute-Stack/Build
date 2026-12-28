import { useEffect } from "react";

// WKWebView consumes native Edit-menu accelerators before web editors see them.
// Offer undo/redo to the focused editor first; ordinary inputs retain native undo.
export function useNativeEditorHistory() {
  useEffect(() => {
    let lastCanvas: HTMLElement | null = null;
    function remember(event: Event) {
      if (event.target instanceof Element) lastCanvas = event.target.closest<HTMLElement>(".excalidraw");
    }
    function history(event: Event) {
      const active = document.activeElement;
      // A canvas menu can remove its focused button when it closes.
      const target = active === document.body && lastCanvas?.isConnected && lastCanvas.getClientRects().length
        ? lastCanvas : active;
      if (!(target instanceof HTMLElement) || !target.closest(".excalidraw, .tiptap, .monaco-editor, .design-workspace")) return;
      if (target.closest(".design-workspace") && target.closest("input, textarea, select, [contenteditable=true]")) return;
      const mac = /Mac|iPhone|iPad/.test(navigator.platform);
      const handled = !target.dispatchEvent(new KeyboardEvent("keydown", {
        key: "z", code: "KeyZ", keyCode: 90, which: 90,
        metaKey: mac, ctrlKey: !mac, shiftKey: event.type === "oms-redo",
        bubbles: true, cancelable: true,
      }));
      if (handled) event.preventDefault();
    }
    document.addEventListener("pointerdown", remember, true);
    document.addEventListener("oms-undo", history);
    document.addEventListener("oms-redo", history);
    return () => { document.removeEventListener("pointerdown", remember, true); document.removeEventListener("oms-undo", history); document.removeEventListener("oms-redo", history); };
  }, []);
}
