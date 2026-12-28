import { useState } from "react";
import { readLocalState, saveLocalState } from "../services/ideSession";

export type MarkdownView = "text" | "preview";
const preferenceKey = "oms.editor.markdownView";

export function useMarkdownView() {
  const [view, setView] = useState<MarkdownView>(() => readLocalState<unknown>(preferenceKey, "text") === "preview" ? "preview" : "text");
  function selectView(value: MarkdownView) {
    setView(value);
    saveLocalState(preferenceKey, value);
  }
  return { view, selectView };
}
