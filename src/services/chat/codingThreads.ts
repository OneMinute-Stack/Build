import { appStorage } from "../appStorage.ts";
import type { AgentItem, Conversation, Provider } from "./native";

export const otherProvider = (provider: Provider) => provider === "claude" ? "codex" : "claude";
export const providerName = (provider: Provider) => provider === "claude" ? "Claude" : "Codex";
type Step = { provider: Provider; turn: string; client: string; label?: string; secondary?: boolean };
type Switch = Step & { lead?: Step };
// The last item of the other model's history that a native session was given.
// The turn still identifies it if a provider renumbers items on reload.
export type Mark = { item: string; turn?: string };
export type CodingThread = { claude: string; codex: string; switches: Switch[]; received?: Partial<Record<Provider, Mark>> };
export const latestProvider = (thread: CodingThread) => thread.switches[thread.switches.length - 1].provider;

// Keep native histories authoritative. Only IDs and provider switch points live here.
export function codingThreads(workspace: string) {
  const key = "build.chat.threads." + workspace;
  const threads = new Set<CodingThread>();
  // Keyed by native session, so a replacement session starts with nothing.
  const marks = new Map<string, Mark>();
  try {
    for (const thread of JSON.parse(localStorage.getItem(key) ?? "[]")) {
      if (thread?.claude && thread.codex && Array.isArray(thread.switches) && thread.switches.length &&
          thread.switches.every((step: Switch) => step?.turn && ["claude", "codex"].includes(step.provider))) {
        threads.add(thread);
        for (const provider of ["claude", "codex"] as const) {
          const mark = thread.received?.[provider];
          if (typeof mark?.item === "string") marks.set(thread[provider], mark);
        }
      }
    }
  } catch { /* Storage may be unavailable in restricted webviews. */ }
  function save() {
    for (const thread of threads) thread.received = { claude: marks.get(thread.claude), codex: marks.get(thread.codex) };
    try { appStorage.setItem(key, JSON.stringify([...threads])); } catch { /* Retain live links. */ }
  }
  function find(provider: Provider, id?: string | null) {
    if (id) for (const thread of threads) if (thread[provider] === id) return thread;
  }
  return {
    find,
    received: (session?: string | null) => session ? marks.get(session) : undefined,
    deliver(session: string, mark: Mark) {
      if (marks.get(session)?.item === mark.item) return;
      marks.set(session, mark);
      save();
    },
    // A provider no longer has its half of a conversation. Continue it in a new session.
    replace(previous: string, session: string) {
      for (const thread of threads) for (const provider of ["claude", "codex"] as const) {
        if (thread[provider] === previous) thread[provider] = session;
      }
      marks.delete(previous);
      save();
    },
    link(claude: string, codex: string, step: Switch) {
      const thread = find("claude", claude) ?? { claude, codex, switches: [] };
      if (thread.codex !== codex || (thread.switches.length && latestProvider(thread) === step.provider)) return;
      thread.switches.push(step);
      threads.add(thread);
      save();
    },
    remove(thread: CodingThread) {
      threads.delete(thread);
      marks.delete(thread.claude); marks.delete(thread.codex);
      save();
    },
    combine(rows: Map<string, Conversation>, running: Set<string>) {
      for (const thread of threads) {
        const first = otherProvider(thread.switches[0].provider);
        const provider = latestProvider(thread);
        const a = rows.get("claude:" + thread.claude), b = rows.get("codex:" + thread.codex);
        if (!a && !b) continue;
        const original = (first === "claude" ? a : b) ?? a ?? b!;
        const id = thread[provider], identity = provider + ":" + id;
        rows.delete("claude:" + thread.claude);
        rows.delete("codex:" + thread.codex);
        rows.set(identity, { provider, id, mixed: true, title: original.title, updated: Math.max(a?.updated ?? 0, b?.updated ?? 0) });
        if (running.has("claude:" + thread.claude) || running.has("codex:" + thread.codex)) running.add(identity);
      }
    },
  };
}

// Keep usage tied to the source session without exposing its branch IDs
// to the active provider. Cache the display copy between deltas.
export function foreignHistory(items: AgentItem[]) {
  const visible = items.map(item => ({
    ...item, sourceUsageId: item.turnId ?? item.messageId, turnId: undefined, messageId: undefined,
  }));
  return { items, visible };
}

// Walk backwards because both providers page from the end. A missing boundary
// means the loaded page starts partway through that provider's run.
export function codingTranscript(own: AgentItem[], foreign: ReturnType<typeof foreignHistory>, provider: Provider, thread?: CodingThread) {
  const other = otherProvider(provider);
  const { visible } = foreign;
  if (!thread) return [...visible, ...own];
  const pages = { [provider]: own, [other]: foreign.items };
  const pending = latestProvider(thread) !== provider ? own.findIndex(item => item.delivery === "pending") : -1;
  if (pending >= 0) pages[provider] = own.slice(0, pending);
  const ends = { claude: pages.claude.length, codex: pages.codex.length };
  const runs: AgentItem[][] = [];
  for (let i = thread.switches.length - 1; i >= 0; i--) {
    const step = thread.switches[i], page = pages[step.provider], end = ends[step.provider];
    let start = end;
    while (start > 0) {
      const item = page[--start];
      if (item.kind !== "user") continue;
      if (step.client && (item.id === step.client || item.clientId === step.client)) break;
      // Codex keeps follow-ups in one turn. Histories without client IDs
      // still switch providers at the first prompt of that turn.
      if (item.turnId === step.turn && (!step.client || !item.clientId) && page[start - 1]?.turnId !== step.turn) break;
    }
    runs.push((step.provider === provider ? own : visible).slice(start, end));
    ends[step.provider] = start;
  }
  const first = otherProvider(thread.switches[0].provider);
  runs.push((first === provider ? own : visible).slice(0, ends[first]));
  if (pending >= 0) runs.unshift(own.slice(pending));
  const ordered = runs.reverse().flat();
  const roles = new Map<string, Step>();
  for (const step of thread.switches) {
    for (const entry of [step.lead, step]) if (entry?.label) {
      roles.set(entry.turn, entry);
      roles.set(entry.client, entry);
    }
  }
  const assigned = new Set<Step>();
  return roles.size ? ordered.map(item => {
    if (item.kind !== "user") return item;
    const role = roles.get(item.turnId ?? item.sourceUsageId ?? "") ?? roles.get(item.clientId ?? item.id);
    if (!role || assigned.has(role)) return item;
    assigned.add(role);
    return { ...item, assignment: role.label, delegated: role.secondary };
  }) : ordered;
}
