import { overCodingChat } from "./useFileTabDrag";
import { useEffect, useRef, useState, type RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { monaco } from "../services/monaco";
import type { Attachment } from "../services/chat/native";
import { codeReference } from "../services/chat/codeContext";

export function useCodingContext(workspace: string, editor: RefObject<monaco.editor.IStandaloneCodeEditor | null>, visible: boolean, openChat: () => void) {
  const attach = useRef<((file: Attachment) => void) | null>(null);
  const [dropping, setDropping] = useState(false);

  const root = workspace.replace(/[\\/]$/, "");
  function addSelection() {
    const instance = editor.current;
    const model = instance?.getModel();
    const range = instance?.getSelection();
    if (!model || !range || range.isEmpty()) return false;
    const { startLineNumber: startLine, endLineNumber, startColumn, endColumn } = range;
    const file = codeReference(root + model.uri.path, {
      startLine, endLine: endLineNumber, startColumn, endColumn, text: model.getValueInRange(range),
    });
    openChat();
    attach.current?.(file);
    return true;
  }
  const selectionAction = useRef(addSelection);
  selectionAction.current = addSelection;
  useEffect(() => {
    const action = editor.current?.addAction({
      id: "build.addSelectionToChat", label: "Add selection to Coding Agent",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyJ],
      keybindingContext: "editorTextFocus",
      precondition: "editorHasSelection", contextMenuGroupId: "navigation", contextMenuOrder: 0,
      run: () => { selectionAction.current(); },
    });
    return () => action?.dispose();
  }, [editor]);

  useEffect(() => {
    if (!visible) return;
    // Monaco captures the pointer during a text drag, so use screen coordinates
    // to tell whether the selection was released over the chat.
    let drag: AbortController | undefined;
    function cancel() {
      drag?.abort();
      setDropping(false);
    }
    const mouse = editor.current?.onMouseDown(({ event, target }) => {
      const range = editor.current?.getSelection();
      if (!event.leftButton || event.detail !== 1 || !target.position || !range || range.isEmpty() || !range.containsPosition(target.position)) return;
      drag?.abort();
      drag = new AbortController();
      const options = { signal: drag.signal, capture: true };
      window.addEventListener("pointermove", e => setDropping(overCodingChat(e.clientX, e.clientY)), options);
      window.addEventListener("pointerup", e => {
        cancel();
        if (overCodingChat(e.clientX, e.clientY)) selectionAction.current();
      }, options);
      window.addEventListener("pointercancel", cancel, options);
      window.addEventListener("keydown", cancel, options);
      window.addEventListener("blur", cancel, options);
    });
    return () => { mouse?.dispose(); cancel(); };
  }, [editor, visible]);

  useEffect(() => {
    if (!visible || !isTauri()) return;
    let disposed = false;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (disposed) return;
      const over = payload.type !== "leave" && overCodingChat(payload.position.x / window.devicePixelRatio, payload.position.y / window.devicePixelRatio);
      setDropping(over && payload.type !== "drop");
      if (over && payload.type === "drop") {
        for (const path of payload.paths) attach.current?.(codeReference(path));
      }
    }).catch(error => { console.error("Could not listen for file drops", error); return () => {}; });
    return () => { disposed = true; void listener.then(stop => stop()).catch(console.error); };
  }, [visible]);

  function addFile(path: string) { attach.current?.(codeReference(root + "/" + path)); }
  return { attach, dropping, addFile, addSelection };
}
