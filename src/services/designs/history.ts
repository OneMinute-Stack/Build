import type { DesignDocument } from "./model.ts";
export type DesignHistory = { past: DesignDocument[]; future: DesignDocument[]; group?: string };
const MAX_ENTRIES = 50;
const MAX_BYTES = 8 * 1024 * 1024;
function trim(documents: DesignDocument[]) {
  let bytes = 0, start = documents.length;
  while (start > 0 && documents.length - start < MAX_ENTRIES) {
    const size = JSON.stringify(documents[start - 1]).length * 2;
    if (bytes + size > MAX_BYTES) break;
    bytes += size; start--;
  }
  return documents.slice(start);
}
export function rememberEdit(history: DesignHistory, document: DesignDocument, group?: string) {
  if (!group || history.group !== group) history.past = trim([...history.past, document]);
  history.group = group; history.future = [];
}
export function travelHistory(history: DesignHistory, current: DesignDocument, direction: "undo" | "redo"): DesignDocument | null {
  history.group = undefined;
  const source = direction === "undo" ? history.past : history.future, target = direction === "undo" ? history.future : history.past;
  const document = source.pop(); if (!document) return null;
  const next = trim([...target, current]); if (direction === "undo") history.future = next; else history.past = next;
  // Undo restores content, but revisions always move forward for knowledge consumers.
  return { ...document, revision: current.revision + 1 };
}
