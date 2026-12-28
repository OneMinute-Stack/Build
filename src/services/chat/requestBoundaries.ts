import { appStorage } from "../appStorage.ts";
import type { AgentItem } from "./native";

// Providers omit resolved permission prompts from history. Store only the IDs
// immediately preceding those prompts, never commands or permission contents.
const key = (thread: string) => `build.chat.requestBoundaries.${thread}`;

function read(thread: string): Set<string> {
  try {
    const ids = JSON.parse(localStorage.getItem(key(thread)) ?? "[]");
    if (Array.isArray(ids)) return new Set(ids);
  } catch { /* Storage can be unavailable in restricted webviews. */ }
  return new Set();
}

export function markRequestBoundary(items: AgentItem[], thread?: string | null) {
  const last = items[items.length - 1];
  if (last?.kind !== "activity" || last.breakAfter) return items;
  if (thread) {
    const ids = read(thread).add(last.id);
    try { appStorage.setItem(key(thread), JSON.stringify([...ids])); } catch { /* Keep the live boundary. */ }
  }
  return [...items.slice(0, -1), { ...last, breakAfter: true }];
}

export function restoreRequestBoundaries(items: AgentItem[], thread: string) {
  const ids = read(thread);
  return ids.size ? items.map(item => ids.has(item.id) ? { ...item, breakAfter: true } : item) : items;
}

export function clearRequestBoundaries(thread: string) {
  try { appStorage.removeItem(key(thread)); } catch { /* Storage unavailable. */ }
}
