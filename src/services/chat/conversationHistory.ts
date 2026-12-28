import { claudeMessage } from "./claude.ts";
import { codexTurnItems } from "./codex.ts";
import { conversationRecord, conversationRecords, type ConversationSummary } from "./conversationRecords.ts";
import { conversationTransfer, type Transfer } from "./conversationTransfer.ts";
import { providerName, type codingThreads, type Mark } from "./codingThreads.ts";
import type { AgentConnection, AgentItem, Provider } from "./native";

type History = { items: AgentItem[]; summary?: ConversationSummary };
type Found = (items: AgentItem[]) => boolean;
// A conversation as it was at one moment, so work that starts afterwards stays
// separate. `read` loads native pages behind the ones the chat has shown.
export type HistoryView = History & { provider: Provider; read: (found?: Found) => Promise<History & { complete: boolean }> };
export type HistorySource = { view: () => HistoryView | undefined };

// Claude drops everything before a compaction from its history and leaves its
// own summary. The chat hides that message, but it is all that remains.
function claudeSummary(messages: Record<string, any>[]): ConversationSummary | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { isCompactSummary, message, uuid, timestamp } = messages[i];
    if (!isCompactSummary) continue;
    const text = typeof message?.content === "string" ? message.content
      : (message?.content ?? []).map((part: { text?: string }) => part.text ?? "").join("\n");
    if (text.trim()) return { id: uuid, text, at: Date.parse(timestamp) || undefined };
  }
}

// Tokens in Claude's context after its most recent reply.
export function claudeContext(message: Record<string, any>) {
  const usage = message.type === "assistant" && !message.parent_tool_use_id && message.message?.usage;
  if (!usage) return 0;
  return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"]
    .reduce((total, key) => total + (Number(usage[key]) || 0), 0);
}

export async function historyPage(connection: AgentConnection, provider: Provider, threadId: string, cursor: string | null, limit?: number) {
  if (provider === "codex") {
    const page = await connection.request("thread/turns/list", { threadId, cursor, limit });
    return { items: [...page.data].reverse().flatMap(codexTurnItems) as AgentItem[], cursor: (page.nextCursor ?? null) as string | null, used: 0 };
  }
  const page = await connection.request("session/read", { sessionId: threadId, cursor, limit });
  const messages: Record<string, any>[] = page.messages;
  let used = 0;
  for (let i = messages.length - 1; i >= 0 && !used; i--) used = claudeContext(messages[i]);
  return { items: messages.reduce(claudeMessage, []), cursor: (page.nextCursor ?? null) as string | null, summary: claudeSummary(messages), used };
}

const earlierPage = (provider: Provider) => provider === "codex" ? 30 : 100;

// Keep a newer tool result when its original call crosses a page boundary.
export function mergeEarlier(earlier: AgentItem[], items: AgentItem[]) {
  const newer = new Map(items.map(item => [item.id, item]));
  const merged = earlier.map(item => {
    const latest = newer.get(item.id);
    if (!latest) return item;
    newer.delete(item.id);
    return latest.kind === "activity" && item.kind === "activity"
      ? { ...item, ...latest, title: item.title, detail: item.detail ?? latest.detail } : latest;
  });
  return [...merged, ...newer.values()];
}

// Read back to the start, or until `found`, without changing the chat.
export async function earlierHistory(connection: AgentConnection, provider: Provider, threadId: string, loaded: History, cursor: string | null, found?: Found) {
  let { items, summary } = loaded;
  const visited = new Set<string>();
  while (cursor && !found?.(items)) {
    if (visited.has(cursor)) throw new Error("Could not load the complete conversation. Please try again.");
    visited.add(cursor);
    const page = await historyPage(connection, provider, threadId, cursor, earlierPage(provider));
    items = mergeEarlier(page.items, items);
    summary ??= page.summary;
    cursor = page.cursor;
  }
  return { items, summary, complete: true };
}

// All of a conversation that isn't open in this chat. A peek leaves it with
// whichever agent has it open, even while that agent is working.
export async function savedHistory(connection: AgentConnection, provider: Provider, threadId: string, signal: AbortSignal) {
  const peek: AgentConnection = { ...connection, request: (method, params) => {
    signal.throwIfAborted();
    return connection.request(method, { ...params as object, peek: true });
  } };
  const page = await historyPage(peek, provider, threadId, null, earlierPage(provider));
  return earlierHistory(peek, provider, threadId, page, page.cursor);
}

function markIndex(items: AgentItem[], mark: Mark) {
  let turn = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].id === mark.item || items[i].clientId === mark.item) return i;
    if (turn < 0 && mark.turn && items[i].turnId === mark.turn) turn = i;
  }
  return turn;
}

// Whether another model has done something this session has not been told about.
export function hasNews(items: AgentItem[], mark?: Mark) {
  const start = mark ? markIndex(items, mark) + 1 : 0;
  for (let i = items.length - 1; i >= start; i--) if (conversationRecord(items[i])) return true;
  return false;
}

export type Handoff = {
  prepare: (session: string | null, budget: number) => Promise<Transfer | undefined>;
  delivered: (session: string) => void;
  replaced: (previous: string, session: string) => void;
};

// Everything one model did that the other has not received yet. What counts is
// fixed here. Native history is read once the receiving turn has started.
export function createHandoff(source: HistorySource | undefined, threads: ReturnType<typeof codingThreads>): Handoff | undefined {
  const view = source?.view();
  const sent = view?.items.filter(item => !item.delivery || item.delivery === "sent") ?? [];
  if (!view || !sent.length) return;
  const mark: Mark = { item: sent[sent.length - 1].id, turn: [...sent].reverse().find(item => item.turnId)?.turnId };
  return {
    async prepare(session, budget) {
      const previous = threads.received(session);
      const found = (items: AgentItem[]) => !!previous && markIndex(items, previous) >= 0;
      // A signed-out or busy provider must not stop the user from switching.
      const { items, summary, complete } = await view.read(found).catch(() => ({ ...view, complete: false }));
      const start = previous ? markIndex(items, previous) + 1 : 0;
      return conversationTransfer(conversationRecords(items.slice(start), start ? undefined : summary), providerName(view.provider), budget, complete);
    },
    delivered(session) { threads.deliver(session, mark); },
    replaced: threads.replace,
  };
}
