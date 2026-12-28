import { useCallback, useSyncExternalStore } from "react";
import type { editor } from "monaco-editor";

export function useMarkdownContent(model: editor.ITextModel) {
  const subscribe = useCallback((notify: () => void) => {
    const listener = model.onDidChangeContent(notify);
    return () => listener.dispose();
  }, [model]);
  const snapshot = useCallback(() => model.isDisposed() ? "" : model.getValue(), [model]);
  return useSyncExternalStore(subscribe, snapshot);
}
