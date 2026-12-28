import { conversationRecords } from "./conversationRecords.ts";
import { providerName } from "./codingThreads.ts";
import type { HistoryView } from "./conversationHistory.ts";

const entries = 40, preview = 160, characters = 8_000;

function whole(value: unknown) { return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0; }

// The build_thread_read tool. It only ever sees the views of its own chat.
export async function readThread(args: unknown, views: HistoryView[]) {
  const { itemId, offset, before } = (args ?? {}) as Record<string, unknown>;
  const unavailable: string[] = [];
  const load = async (view: HistoryView, id?: string) => {
    const history = await view.read(id ? items => items.some(item => item.id === id) : undefined).catch(() => {
      unavailable.push(providerName(view.provider));
      return view;
    });
    // Each provider's own order is exact. Times only place the two side by side.
    let time = 0;
    return conversationRecords(history.items, history.summary).map(record => {
      time = Math.max(time, record.at ?? 0);
      const from = providerName(view.provider);
      const text = [record.command && "$ " + record.command, record.paths?.join("\n"), record.text].filter(Boolean).join("\n");
      return { time, id: record.id, kind: record.kind, text, result: record.result, ...(record.kind === "user" ? { from: "user", to: from } : { from }) };
    });
  };
  const missing = () => unavailable.length ? { unavailable: `${unavailable.join(" and ")} history could not be loaded completely.` } : {};
  if (typeof itemId === "string" && itemId) {
    // Look at what is already loaded before reading any older pages.
    const ordered = [...views].sort((a, b) => Number(b.items.some(item => item.id === itemId)) - Number(a.items.some(item => item.id === itemId)));
    for (const view of ordered) {
      const record = (await load(view, itemId)).find(entry => entry.id === itemId);
      if (!record) continue;
      const { time: _, text, ...details } = record;
      const start = whole(offset), end = start + characters;
      return { ...details, text: text.slice(start, end), nextOffset: end < text.length ? end : null };
    }
    throw Error(["No entry with this ID in the conversation.", missing().unavailable].filter(Boolean).join(" "));
  }
  const all = (await Promise.all(views.map(view => load(view)))).flat().sort((a, b) => a.time - b.time);
  const position = typeof before === "string" && before ? all.findIndex(entry => entry.id === before) : all.length;
  if (position < 0) throw Error("No entry with this ID in the conversation.");
  const start = Math.max(0, position - entries);
  return {
    entries: all.slice(start, position).map(({ time: _, text, ...details }) => ({ ...details, preview: text.slice(0, preview), characters: text.length })),
    before: start ? all[start].id : null, ...missing(),
  };
}
