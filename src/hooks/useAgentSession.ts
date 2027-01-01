import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useChatDraft } from "./useChatDraft";
import { draftKey } from "../services/chat/drafts";
import { useCodingFullAccess } from "./useCodingFullAccess";
import { runDelegation, type Delegation } from "../services/chat/delegation";
import { createAgentSession, type AgentToolHandler } from "../services/chat/session";
import { codingThreads, codingTranscript, foreignHistory, latestProvider, otherProvider, providerName } from "../services/chat/codingThreads";
import { createHandoff, hasNews } from "../services/chat/conversationHistory";
import { conversationReferences, type LoadConversations } from "../services/chat/conversationReference";
import type { Attachment, Conversation, Provider, TurnSettings } from "../services/chat/native";

type Session = ReturnType<typeof createAgentSession>;

// Navigation selects a session; it never disposes another conversation's worker.
// Research AI is one chat for all boards: `boardId` only tells it which one is open.
export function useAgentSession(workspace: string, provider: Provider, onFilesChanged: () => void, visible = true, profile: "coding" | "research" | "design" = "coding", onToolCall?: AgentToolHandler, boardId?: string, designId?: string, readCodingChats?: LoadConversations) {
  const threads = useMemo(() => profile === "coding" ? codingThreads(workspace) : undefined, [workspace, profile]);
  const pool = useRef(new Map<string, Session[]>());
  const partners = useRef(new WeakMap<Session, Session>());
  // A new provider may allocate an ID and then reject the first message.
  // Until a turn is accepted, keep navigation and drafts on the original row.
  const handoffTargets = useRef(new WeakSet<Session>());
  function pair(a: Session, b: Session) {
    partners.current.set(a, b); partners.current.set(b, a);
    if (threads && a.identity() && !b.identity()) handoffTargets.current.add(b);
    if (threads) { a.setPeer(b); b.setPeer(a); }
  }
  function unpair(entry: Session) {
    const other = partners.current.get(entry);
    for (const half of [entry, other]) if (half) {
      partners.current.delete(half);
      handoffTargets.current.delete(half);
      half.setPeer(undefined);
    }
  }
  const key = JSON.stringify([workspace, provider, profile, designId]);
  const navigation = useRef(0);
  const selected = useRef(new Map<string, ReturnType<typeof createAgentSession>>());
  const [selection, select] = useState<{ key: string; session: ReturnType<typeof createAgentSession> }>();
  const groups = useMemo(() => (["codex", "claude"] as const).map(owner => {
    const groupKey = JSON.stringify([workspace, owner, profile]);
    let entries = pool.current.get(groupKey);
    // Consolidate existing canvas pools during a live UI update without
    // disconnecting their workers or losing the selected conversations.
    for (const [previousKey, previous] of pool.current) {
      if (previousKey === groupKey || JSON.stringify(JSON.parse(previousKey).slice(0, 3)) !== groupKey) continue;
      if (!selected.current.has(previousKey) && previous[1]) selected.current.set(previousKey, previous[1]);
      if (!entries) entries = previous;
      else {
        const history = entries[0].history.rows.length >= previous[0].history.rows.length ? entries[0] : previous[0];
        entries = [history, ...new Set([...entries, ...previous].filter(entry => entry !== history))];
      }
      pool.current.delete(previousKey);
    }
    if (!entries) {
      const history = createAgentSession(workspace, owner, onFilesChanged, profile, onToolCall, boardId, designId);
      // The first entry only lists/deletes history, so list requests never queue behind a turn.
      entries = [history];
    }
    pool.current.set(groupKey, entries);
    return { provider: owner, entries };
  }), [workspace, profile]);
  // Picked chats are read on the listing connections, which never own one.
  const references = useMemo(() => threads && conversationReferences(workspace, threads,
    owner => groups.find(group => group.provider === owner)!.entries[0].connect()), [workspace, threads, groups]);
  for (const group of groups) group.entries[0].history.load = references ?? readCodingChats;
  // Design history and native ownership are project-wide. Only the selected
  // conversation/composer is canvas-specific; reopening a chat reuses its owner.
  const selectionKey = (owner: Provider) => JSON.stringify([workspace, owner, profile, designId]);
  for (const group of groups) {
    const targetKey = selectionKey(group.provider);
    if (!selected.current.has(targetKey)) {
      const home = createAgentSession(workspace, group.provider, onFilesChanged, profile, onToolCall, boardId, designId, group.entries[0].history);
      group.entries.push(home);
      selected.current.set(targetKey, home);
    }
  }
  const session = selection?.key === key ? selection.session : selected.current.get(key)!;
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const partner = threads && partners.current.get(session);
  // Hiding the chat panel keeps the same conversation selected for browser testing.
  for (const group of groups) for (const entry of group.entries) {
    entry.updateCallbacks(onFilesChanged, onToolCall, entry === session || entry === partner, boardId);
  }
  const peer = useSyncExternalStore(partner?.subscribe ?? session.subscribe, partner?.getSnapshot ?? session.getSnapshot);
  const other = otherProvider(provider);
  const thread = threads?.find(provider, state.sessionId) ?? threads?.find(other, partner?.identity());
  const switching = partner && peer.sessionId && !thread && handoffTargets.current.has(session);
  const last = thread ? latestProvider(thread) : switching ? other : provider;
  // Highlight the requested row while its native history is still loading.
  const opening = !state.sessionId && !!session.identity() && state.working;
  const currentId = thread?.[last] ?? (opening ? session.identity() : last === provider ? state.sessionId : peer.sessionId) ?? null;
  const draftScope = JSON.stringify([workspace, profile, designId]);
  // Design and research keep the previous session as context until the
  // first message on a manually selected provider is accepted.
  const continuing = !threads && state.contextSessionId && state.contextSessionId !== state.sessionId;
  const composerKey = continuing ? draftKey(draftScope, other, state.contextSessionId)
    : draftKey(draftScope, last, currentId, thread);
  const composer = useChatDraft(composerKey, session, !currentId);
  const foreign = useMemo(() => partner && foreignHistory(peer.items), [partner, peer.items]);
  const items = useMemo(() => foreign
    ? codingTranscript(state.items, foreign, provider, thread)
    : state.items, [state.items, foreign, provider, thread, thread?.switches.length]);
  const received = threads?.received(state.sessionId);
  const news = useMemo(() => !!threads && !!partner && hasNews(peer.items, received), [threads, partner, peer.items, received]);
  // Subscribe to list changes and activity across providers, without copying streamed messages.
  const sessionCount = groups.reduce((count, group) => count + group.entries.length, 0);
  // A project grant also applies to this provider's background conversations.
  const access = useCodingFullAccess(workspace, !!threads && !!workspace, session.actions.setError);
  useEffect(() => {
    for (const group of groups) for (const entry of group.entries) entry.setFullAccess(access.grants[group.provider]);
  }, [groups, sessionCount, access.grants]);
  const subscribeActivity = useCallback((notify: () => void) => {
    const unsubscribe = groups.flatMap(group => group.entries.map(entry => entry.subscribe(notify)));
    return () => unsubscribe.forEach(stop => stop());
  }, [groups, sessionCount, groups[0].entries[groups[0].entries.length - 1], groups[1].entries[groups[1].entries.length - 1]]);
  const activity = useSyncExternalStore(subscribeActivity, () => JSON.stringify(groups.map(group => [
    group.entries[0].history.version,
    group.entries.map(entry => [entry.identity(), entry.getSnapshot().busy, entry.getSnapshot().lastPromptAt]),
  ])));
  const combined = useMemo(() => {
    const rows = new Map<string, Conversation>();
    const runningIds = new Set<string>();
    for (const group of groups) {
      for (const chat of group.entries[0].history.rows) rows.set(`${group.provider}:${chat.id}`, chat);
      for (const entry of group.entries) {
        const id = entry.identity();
        if (!id) continue;
        const identity = `${group.provider}:${id}`;
        if (handoffTargets.current.has(entry) && !threads?.find(group.provider, id)) {
          rows.delete(identity);
          continue;
        }
        const snapshot = entry.getSnapshot();
        if (snapshot.busy) runningIds.add(identity);
        // Apply the same prompt time to both halves before merging. During a
        // model switch the new provider may not have a native ID yet.
        const submitted = Math.max(snapshot.lastPromptAt, partners.current.get(entry)?.getSnapshot().lastPromptAt ?? 0);
        const saved = rows.get(identity);
        if (saved) {
          if (submitted) rows.set(identity, { ...saved, updated: submitted });
        } else {
          const first = snapshot.items.find(item => item.kind === "user");
          rows.set(identity, { id, provider: group.provider, title: first?.text || "New session", updated: submitted || first?.timestamp || 0 });
        }
      }
    }
    threads?.combine(rows, runningIds);
    return {
      history: [...rows.values()].sort((a, b) => b.updated - a.updated), runningIds,
      historyLoading: groups.some(group => group.entries[0].history.loading),
      historyCursor: groups.some(group => group.entries[0].history.cursor) ? JSON.stringify(groups.map(group => group.entries[0].history.cursor)) : null,
    };
  }, [groups, activity, threads]);
  const loadHistory = useCallback(async (more = false, background = false) => {
    await Promise.all(groups.map(group => group.entries[0].actions.loadHistory(more, background || group.provider !== provider)));
  }, [groups, provider]);
  // Listing uses each provider's existing history client, independently of navigation.
  useEffect(() => {
    if (!visible) return;
    void loadHistory(false, true);
    const refresh = () => void loadHistory(false, true);
    window.addEventListener("build-agent-auth-changed", refresh);
    return () => window.removeEventListener("build-agent-auth-changed", refresh);
  }, [loadHistory, visible]);
  const lifetime = useRef(0);
  useEffect(() => {
    const epoch = ++lifetime.current;
    return () => { queueMicrotask(() => {
      if (lifetime.current !== epoch) return; // React Strict Mode immediately reattaches.
      for (const entries of pool.current.values()) for (const entry of entries) entry.dispose();
      pool.current.clear();
    }); };
  }, []);
  function newChat(targetProvider = provider) {
    composer.forget(draftKey(draftScope, targetProvider, null));
    navigation.current++;
    const targetKey = selectionKey(targetProvider);
    const entries = groups.find(group => group.provider === targetProvider)!.entries;
    let home = selected.current.get(targetKey);
    if (home && (partners.current.has(home) || home.identity() || home.getSnapshot().items.length || home.getSnapshot().busy || home.getSnapshot().working)) home = undefined;
    if (!home) {
      home = createAgentSession(workspace, targetProvider, onFilesChanged, profile, onToolCall, boardId, designId, entries[0]?.history);
      entries.push(home);
    }
    // An unused composer may have a permission override from a previous draft.
    if (profile === "coding") home.actions.setPermission("ask");
    selected.current.set(targetKey, home); select({ key: targetKey, session: home });
    if (home === session) void home.actions.loadHistory(false, true);
    return home;
  }
  function switchProvider(next: Provider) {
    if (next === provider) return session;
    if (!items.length && !session.identity()) return newChat(next);
    navigation.current++;
    const nextKey = selectionKey(next);
    const entries = groups.find(group => group.provider === next)!.entries;
    let target = partners.current.get(session);
    if (!target || !entries.includes(target)) {
      target = createAgentSession(workspace, next, onFilesChanged, profile, onToolCall, boardId, designId, entries[0]?.history);
      entries.push(target);
      pair(session, target);
    }
    if (threads) target.setApprovalRoot(session.approvalThread());
    else target.continueFrom(state.items, state.contextSessionId ?? undefined);
    selected.current.set(nextKey, target);
    select({ key: nextKey, session: target });
    return target;
  }
  function delegate(plan: Delegation, text: string, files: Attachment[], settings: TurnSettings) {
    if (!threads || state.busy || state.working || partner && (peer.busy || peer.working)) return Promise.resolve(false);
    const entries = groups.find(group => group.provider === other)!.entries;
    const sibling = partner ?? createAgentSession(workspace, other, onFilesChanged, profile, onToolCall, undefined, undefined, entries[0].history);
    if (!partner) {
      entries.push(sibling);
      pair(session, sibling);
      sibling.setApprovalRoot(session.approvalThread());
    }
    const sessions = provider === "claude" ? { claude: session, codex: sibling } : { codex: session, claude: sibling };
    const lead = sessions[plan.first.provider];
    const nextKey = selectionKey(plan.first.provider);
    selected.current.set(nextKey, lead);
    select({ key: nextKey, session: lead });
    session.actions.setError(""); sibling.actions.setError("");
    return runDelegation(plan, sessions, threads, text, files, settings);
  }
  function send(text: string, files: Attachment[], settings: TurnSettings, owner = provider) {
    const target = switchProvider(owner);
    const snapshot = target.getSnapshot();
    if (thread && snapshot.sessionId !== thread[owner] && !target.lost()) {
      target.actions.setError("Reopen this conversation to reconnect the selected model.");
      return Promise.resolve(false);
    }
    if (snapshot.permission === "read-only" && settings.mode !== "verify") settings = { ...settings, mode: "read-only" };
    const from = owner === provider ? partner : session;
    const source = from?.identity();
    if (!threads || !source) return target.actions.send(text, files, settings);
    // Even the model that spoke last can be missing something, for example the
    // other half of a parallel test.
    return target.actions.send(text, files, settings, (id, turn, client) => {
      threads.link(owner === "claude" ? id : source, owner === "codex" ? id : source, { provider: owner, turn, client });
      target.history.notify();
    }, undefined, createHandoff(from, threads));
  }
  // Starts a conversation in the background. The one on screen stays selected.
  async function start(text: string, settings: TurnSettings, owner: Provider, signal: AbortSignal) {
    signal.throwIfAborted();
    const { entries } = groups.find(group => group.provider === owner)!;
    const { history } = entries[0];
    const target = createAgentSession(workspace, owner, onFilesChanged, profile, onToolCall, boardId, designId, history);
    target.updateCallbacks(onFilesChanged, onToolCall, false, boardId);
    target.setFullAccess(access.grants[owner]);
    entries.push(target);
    const cancel = () => void target.actions.stop();
    signal.addEventListener("abort", cancel, { once: true });
    const sent = await target.actions.send(text, [], settings);
    signal.removeEventListener("abort", cancel);
    const id = target.identity();
    if (sent && id) {
      history.notify();
      return id;
    }
    const { error } = target.getSnapshot();
    entries.splice(entries.indexOf(target), 1);
    void target.dispose();
    signal.throwIfAborted();
    throw new Error(error || "The coding session could not start.");
  }
  function ownerFor(id: string, targetProvider: Provider) {
    const group = groups.find(group => group.provider === targetProvider)!;
    // A previously rejected open can retain the requested ID without owning it.
    let target = group.entries.find(entry => entry.getSnapshot().sessionId === id)
      ?? group.entries.find(entry => entry.identity() === id);

    if (!target) {
      target = createAgentSession(workspace, targetProvider, onFilesChanged, profile, onToolCall, boardId, designId, group.entries[0].history);
      group.entries.push(target);
    }
    return target;
  }
  async function resume(id: string, settings: TurnSettings, targetProvider = provider) {
    const target = ownerFor(id, targetProvider);
    if (target.getSnapshot().working) return false;
    const epoch = ++navigation.current;
    const targetKey = selectionKey(targetProvider);
    const previous = selected.current.get(targetKey)!;
    selected.current.set(targetKey, target); select({ key: targetKey, session: target });
    const linked = threads?.find(targetProvider, id);
    const opposite = otherProvider(targetProvider);
    const sibling = linked && ownerFor(linked[opposite], opposite);
    if (sibling && linked) {
      const first = otherProvider(linked.switches[0].provider);
      const root = first + ":" + linked[first];
      target.setApprovalRoot(root);
      sibling.setApprovalRoot(root);
      pair(target, sibling);
    }
    const [ok, restored] = await Promise.all([
      target.actions.resume(id, settings),
      sibling && linked && sibling.actions.resume(linked[opposite]),
    ]);
    const gone = (owner: Provider) => `${providerName(owner)} no longer stores its part of this conversation. Its next turn starts a new ${providerName(owner)} session with the rest of the chat.`;
    if (restored === false) target.actions.setError(sibling!.lost() ? gone(opposite) : sibling!.getSnapshot().error || "Could not load the other model’s messages.");
    // The other half is still there to read and continue from.
    if (!ok && restored && target.lost()) {
      target.actions.setError(gone(targetProvider));
      return true;
    }
    if (!ok && navigation.current === epoch) {
      previous.actions.setError(target.getSnapshot().error);
      selected.current.set(targetKey, previous); select({ key: targetKey, session: previous });
    }
    return ok;
  }
  async function deleteConversation(id: string, targetProvider = provider) {
    const linked = threads?.find(targetProvider, id);
    if (!linked) {
      const deleted = await deleteNative(id, targetProvider);
      if (deleted) composer.forget(draftKey(draftScope, targetProvider, id));
      return deleted;
    }
    for (const group of groups) {
      const owner = group.entries.find(entry => entry.identity() === linked[group.provider]);
      if (owner && (owner === session || owner.getSnapshot().busy || owner.getSnapshot().working)) return false;
    }
    const opposite = otherProvider(targetProvider);
    if (!await deleteNative(linked[opposite], opposite)) return false;
    composer.forget(draftKey(draftScope, targetProvider, id, linked));
    threads!.remove(linked);
    return deleteNative(id, targetProvider);
  }
  async function deleteNative(id: string, targetProvider: Provider) {
    const group = groups.find(group => group.provider === targetProvider)!;
    const entries = group.entries;
    const owner = entries.find(entry => entry.getSnapshot().sessionId === id)
      ?? entries.find(entry => entry.identity() === id);
    if (owner === session || owner?.getSnapshot().busy || owner?.getSnapshot().working) {
      session.actions.setError("Stop the running agent and return to the conversation list before deleting this chat.");
      return false;
    }
    if (owner) {
      try { await owner.destroy(); } catch (error) { session.actions.setError(String(error)); return false; }
      unpair(owner);
      const index = entries.indexOf(owner);
      entries.splice(index, 1);
      for (const [key, entry] of selected.current) if (entry === owner) selected.current.delete(key);
      select(current => current?.session === owner ? undefined : current);
    }
    return entries[0].actions.deleteConversation(id);
  }
  async function branch(...args: Parameters<typeof session.actions.branch>) {
    const ok = await session.actions.branch(...args);
    if (ok && partner) {
      unpair(session);
      session.history.notify();
    }
    return ok;
  }
  // A sequential handoff can leave only the other provider running. In a
  // parallel test, address the selected provider, never broadcast the prompt.
  const followPeer = !state.busy && partner && peer.busy;
  return { ...state, ...session.actions, ...combined, access, references, loadHistory, opening, newChat, start, switchProvider, resume, deleteConversation,
    followUpProvider: followPeer ? other : provider,
    canFollowUp: followPeer ? peer.canFollowUp : state.canFollowUp,
    sendFollowUp: followPeer ? partner.actions.sendFollowUp : session.actions.sendFollowUp,
    items, send, delegate, branch, currentId, currentProvider: last, composer,
    busy: state.busy || !!partner && peer.busy,
    testing: [state.verifying && provider, partner && peer.verifying && other].filter(Boolean) as Provider[],
    error: state.error || (partner ? peer.error : ""),
    setError: (message: string) => { session.actions.setError(message); if (!message) partner?.actions.setError(""); },
    stop: async () => {
      await Promise.all([state.busy && session.actions.stop(), partner && peer.busy && partner.actions.stop()]);
    },
    loadSourceTokenUsage: partner?.actions.loadTokenUsage,
    loadImageView: provider === "codex" ? session.actions.loadImageView : partner?.actions.loadImageView,
    transferPending: threads ? news : state.transferPending,
    working: state.working || !!partner && peer.working,
    turnsCursor: partner && (state.turnsCursor || peer.turnsCursor) ? JSON.stringify([state.turnsCursor, peer.turnsCursor]) : state.turnsCursor,
    loadingEarlier: state.loadingEarlier || !!partner && peer.loadingEarlier,
    moreMessages: async () => { await Promise.all([session.actions.moreMessages(), partner?.actions.moreMessages()]); },
  };
}
