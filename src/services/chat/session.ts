import { progressEvent, startProgress, type AgentProgress } from "./progress";
import { trackConversation } from "./openConversations";
import { providerAccounts } from "../providerAccounts";
import { loadSelectedSkills } from "./projectSkills";
import { conversationTransfer, transferBudget, type ContextUsage, type Transfer } from "./conversationTransfer";
import { conversationRecords, type ConversationRecord, type ConversationSummary } from "./conversationRecords";
import { claudeContext, earlierHistory, historyPage, mergeEarlier, type Handoff, type HistorySource, type HistoryView } from "./conversationHistory";
import { otherProvider, providerName } from "./codingThreads";
import { mentionRanges } from "./workspaceContext";
import { readThread } from "./threadRead";
import type { LoadConversations } from "./conversationReference";
import { visiblePrompt } from "./codeContext.ts";
import { markRequestBoundary, restoreRequestBoundaries, clearRequestBoundaries } from "./requestBoundaries";
import { toolPresentation } from "./activity";
import { claudeTurnMode, codingMode, commandApproval, declinedRequest, fullAccessApproval, fullAccessBlocked, isCodingWriter, type CodingPermission } from "../settings/agent";
import { approvalAction, approvalResult, approved, forgetConversation, remember, watchApprovals, type ApprovalAction, type Decide } from "../settings/approvals";
import { readPreferences, type Preferences } from "../settings/preferences";
import { createScreenStream } from "../designAI/screenStream";
import { designTurnContext } from "../designAI/modelRetry";
import { designReferenceImages } from "../designAI/referenceColors";
import type { ResearchTokenUsage } from "../researchAI/tokenUsage";
import { downloadResearchConversation } from "../researchAI/export";
import { mergeResearchActivity } from "../researchAI/evidence";
import type { ResearchToolContext } from "../researchAI/artifacts";
import type { PreviewContext } from "../browserPreview";
import { appendItemText, connectAgent, upsertItem, optimisticMessage, messageDelivery, finishActivities, type AgentConnection, type AgentItem, type Attachment, type Conversation, type NativeEvent, type Provider, type TurnSettings } from "./native";
import { codexInput, codexItem, codexTurnItems } from "./codex";
import { claudeContent, claudeMessage } from "./claude";
import { agentImagePath } from "./fileLinks";
import { readWorkspaceImage } from "../workspace";
import type { LoadImageView } from "./native";

export type AgentToolHandler = (name: string, args: unknown, context: ResearchToolContext & PreviewContext) => Promise<unknown>;

// One conversation list per workspace/provider/profile pool. Moving
// between open chats should not discard earlier list pages or copy the list.
function createHistory() {
  return {
    rows: [] as Conversation[], cursor: null as string | null,
    loading: false, request: 0, paged: false, version: 0, listeners: new Set<() => void>(),
    // Reads a listed conversation that the user added to a message.
    load: undefined as LoadConversations | undefined,
    notify() { this.version++; for (const listener of this.listeners) listener(); },
  };
}

export function createAgentSession(workspace: string, provider: Provider, onFilesChanged: () => void, profile: "coding" | "research" | "design" = "coding", onToolCall?: AgentToolHandler, openBoard?: string, designId?: string, history = createHistory()) {
  // The board that was open when the user asked. Opening another one later must
  // not change what "this board" means to an agent that is already working.
  let boardId: string | undefined;
  const listeners = new Set<() => void>();
  let revision = 0;
  let preferredSession: string | undefined;
  let permission: CodingPermission = "ask";
  function setPermission(next: CodingPermission) {
    if (profile !== "coding" || busy || working || permission === next) return;
    permission = next;
    changedState();
  }
  // Words can stream in faster than a long chat can be drawn. Show them together;
  // any other change is shown at once and includes them.
  let streaming: ReturnType<typeof setTimeout> | undefined;
  const changedState = () => { clearTimeout(streaming); streaming = undefined; revision++; for (const listener of listeners) listener(); };
  let items: AgentItem[] = [];
  const streamItems = (next: (previous: AgentItem[]) => AgentItem[]) => { items = next(items); streaming ??= setTimeout(changedState, 80); };
  const setItems = (next: AgentItem[] | ((previous: AgentItem[]) => AgentItem[])) => { items = typeof next === "function" ? (next as (previous: AgentItem[]) => AgentItem[])(items) : next; changedState(); };
  let requests: NativeEvent[] = [];
  const approvalActions = new WeakMap<NativeEvent, ApprovalAction>();
  // A request can be cancelled or replaced while fingerprinting or sending a reply.
  const codingRequests = new Map<string | number, NativeEvent>();
  let stopWatching: (() => void) | undefined;
  const setRequests = (next: NativeEvent[] | ((previous: NativeEvent[]) => NativeEvent[])) => {
    requests = typeof next === "function" ? next(requests) : next;
    if (profile === "coding" && requests.length && !stopWatching) stopWatching = watchApprovals(applyPendingApprovals);
    if (!requests.length) { stopWatching?.(); stopWatching = undefined; }
    changedState();
  };
  history.listeners.add(changedState);
  let turnsCursor: string | null = null;
  // Claude's own account of turns it compacted away. The chat doesn't show it.
  let summary: ConversationSummary | undefined;
  let usage: ContextUsage | undefined;
  let turnModel: string | undefined;
  let replyModel: string | undefined;
  // The other model's session in the same conversation.
  let peer: HistorySource | undefined;
  // The provider no longer stores this conversation, so it can only be replaced.
  let lost = false;
  let allowCommands = false;
  let fullAccess = false;
  let approvalRoot: string | undefined;
  let turnMode = "";
  let deviceIds: string[] = [];
  let foreground = true;
  // Codex caches thread permissions and tools until the idle subscription is released.
  const accessFor = (mode: string) => mode === "verify" || mode === "full" ? mode : "standard";
  let loadedAccess = accessFor("");
  let turnSucceeded = false;
  let stopped = false;
  const completion = new Set<(ok: boolean) => void>();
  function completedTurn(): Promise<boolean> {
    return busy ? new Promise(resolve => completion.add(resolve)) : Promise.resolve(turnSucceeded && !stopped);
  }
  const screenStream = profile === "design" && provider === "claude" ? createScreenStream() : undefined;
  function finishTurn() {
    if (profile === "coding") toolAbort.current.abort();
    screenStream?.clear();
    for (const resolve of completion) resolve(turnSucceeded && !stopped);
    completion.clear();
  }
  const deciding = new Set<NativeEvent>();
  function approvalThread() {
    return approvalRoot ?? (current.current.thread ? provider + ":" + current.current.thread : undefined);
  }
  function canChangeAccess() {
    return profile === "coding" && busy && !stopped && permission !== "read-only" && isCodingWriter(provider, turnMode);
  }
  function reusable(request: NativeEvent, preferences = readPreferences()) {
    if (!canChangeAccess() || (provider === "codex" && preferences.fileAccess === "Read only")) return;
    return approvalActions.get(request);
  }
  let progress: AgentProgress | null = null;
  let progressPublishedAt = 0;
  let busy: boolean = false;
  const setBusy = (next: boolean | ((previous: boolean) => boolean)) => {
    const working = busy;
    busy = typeof next === "function" ? (next as (previous: boolean) => boolean)(busy) : next;
    if (!busy) { finishTurn(); codingRequests.clear(); allowCommands = false; progress = null; }
    // The sign-in may have ended since Build last looked.
    if (working && !busy && !turnSucceeded && !stopped) void providerAccounts[provider].refresh(true).catch(() => {});
    changedState();
  };
  let working: boolean = false;
  const setWorking = (next: boolean | ((previous: boolean) => boolean)) => { working = typeof next === "function" ? (next as (previous: boolean) => boolean)(working) : next; changedState(); };
  let preparing: boolean = false;
  const setPreparing = (next: boolean | ((previous: boolean) => boolean)) => { preparing = typeof next === "function" ? (next as (previous: boolean) => boolean)(preparing) : next; changedState(); };
  const pendingUser = ref<string | null>(null);
  let lastSubmission: { id: string; files: string[] } | undefined;
  function appendPrompt(text: string, attachments: Attachment[], id: string, followUpTurn?: string) {
    const prompt = { ...optimisticMessage(text, attachments, id), turnId: followUpTurn, followUp: !!followUpTurn };
    const previous = items[items.length - 1];
    const last = lastSubmission;
    const files = attachments.map(file => file.id);
    // A retry replaces only this chat's last failed copy, never a sent message.
    const retry = previous?.delivery === "failed" && previous.text === prompt.text &&
      last && last.id === previous.id && files.length === last.files.length &&
      files.every((file, index) => file === last.files[index]);
    lastSubmission = { id, files };
    setItems([...(retry ? items.slice(0, -1) : items), prompt]);
  }
  let sendingFollowUp = false;
  const starting = ref(false);
  let error: string = "";
  const setError = (next: string | ((previous: string) => string)) => { error = typeof next === "function" ? (next as (previous: string) => string)(error) : next; changedState(); };
  let sessionId: string | null = null;
  // Native history can lag a send or change again as a background agent works.
  let lastPromptAt = 0;
  let pendingPromptAt = 0;
  const owner = Symbol();
  function setSessionId(id: string | null) {
    sessionId = id;
    trackConversation(owner, provider, id);
    changedState();
  }
  let diff: string = "";
  const setDiff = (next: string | ((previous: string) => string)) => { diff = typeof next === "function" ? (next as (previous: string) => string)(diff) : next; changedState(); };
  const connection = ref<Promise<AgentConnection> | null>(null);
  const connectionEpoch = ref(0);
  const current = ref<{ thread: string | null; turn: string | null; busy: boolean; generation: number; stream: string; loadedConnection: number }>({ thread: null, turn: null, busy: false, generation: 0, stream: "", loadedConnection: 0 });
  const changed = ref(onFilesChanged); changed.current = onFilesChanged;
  const operation = ref(false);
  const toolHandler = ref(onToolCall); toolHandler.current = onToolCall;
  const toolAbort = ref(new AbortController());
  const toolQueue = ref(Promise.resolve());
  const toolCalls = ref(new Set<string>());
  let olderReferences: { thread: string; cursor: string; images: ReturnType<typeof designReferenceImages> } | undefined;
  async function designReferences(thread: string, signal: AbortSignal) {
    const recent = designReferenceImages(items);
    if (recent.length || !turnsCursor) return recent;
    if (olderReferences?.thread === thread && olderReferences.cursor === turnsCursor) return olderReferences.images;
    // Find the latest reference even if its message is outside the visible page.
    const first = turnsCursor, seen = new Set<string>();
    let cursor: string | null = first;
    const c = await client();
    while (cursor && !seen.has(cursor)) {
      signal.throwIfAborted();
      seen.add(cursor);
      const page: { data: Record<string, unknown>[]; messages: Record<string, any>[]; nextCursor: string | null } = provider === "codex" ? await c.request("thread/turns/list", { threadId: thread, cursor })
        : await c.request("session/read", { sessionId: thread, cursor });
      signal.throwIfAborted();
      recent.push(...designReferenceImages(provider === "codex" ? [...page.data].reverse().flatMap(codexTurnItems) : page.messages.reduce(claudeMessage, [])));
      if (recent.length) break;
      cursor = page.nextCursor;
    }
    olderReferences = { thread, cursor: first, images: recent };
    return recent;
  }
  // Only what the user wrote for this turn, never text from a tool or a page.
  function latestRequest() {
    const messages: string[] = [];
    for (const item of [...items].reverse()) if (item.kind === "user") {
      messages.push(item.text);
      if (!item.followUp) break;
    }
    return messages.join("\n");
  }
  const onEvent = (event: NativeEvent) => {
    const p = event.params ?? {};
    if (event.method === "build/sessionState") { restoreRuntime(p); return; }
    if (event.method === "build/persistenceError") { setError(p.message); return; }
    if (p.threadId && current.current.thread && p.threadId !== current.current.thread) return;
    if (!p.turnId || !current.current.turn || p.turnId === current.current.turn) {
      const next = progressEvent(progress, event, provider, items);
      if (next !== progress) {
        const immediate = next?.phase !== progress?.phase || next?.label !== progress?.label || next?.lastAction !== progress?.lastAction;
        progress = next;
        // Token heartbeats update the status at most once a second. Transcript
        // streaming keeps its existing independent rendering behavior.
        if (immediate || Date.now() - progressPublishedAt >= 1000) { progressPublishedAt = Date.now(); changedState(); }
      }
    }
    if (event.method === "build/researchActivity" && profile !== "coding") {
      const item = codexItem(p.item);
      if (item) setItems(value => mergeResearchActivity(value, { ...item, turnId: p.turnId, timestamp: Date.now() }, p.item.assistantCount));
      return;
    }
    if (event.id !== undefined) setItems(value => markRequestBoundary(value, p.threadId ?? p.sessionId ?? current.current.thread));
    if (event.id !== undefined && profile === "coding") {
      if (turnMode === "verify") {
        const result = event.method === "claude/permission" ? { behavior: "deny", message: "Read-only testing" }
          : event.method === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" }
          : event.method.includes("elicitation") ? { action: "decline" }
          : event.method === "item/tool/requestUserInput" ? { answers: {} } : { decision: "decline" };
        void respond(event.id, result);
        return;
      }
      void handleApproval(event, event.id);
      return;
    }
    if (event.id !== undefined && allowCommands && busy && matchesTurn(event)) {
      const approval = commandApproval(event);
      if (approval) { void respond(event.id, approval, event); return; }
    }
    if (event.id !== undefined) { setRequests(value => [...value.filter(request => request.id !== event.id), event]); return; }
    if (event.method === "serverRequest/resolved") { codingRequests.delete(p.requestId); setRequests(value => value.filter(request => request.id !== p.requestId)); return; }
    if (event.method === "build/disconnected") { turnSucceeded = false; toolAbort.current.abort(); connection.current = null; current.current.busy = false; starting.current = false; setPreparing(false); setBusy(false); setRequests([]); setItems(value => finishActivities(value, "interrupted")); setError(p.message); return; }
    if (provider === "codex") {
      if (event.method === "thread/tokenUsage/updated") {
        const used = p.tokenUsage?.last?.totalTokens;
        if (used > 0) usage = { used, window: p.tokenUsage.modelContextWindow ?? undefined, model: turnModel };
      }
      if (event.method === "turn/started") {
        if (current.current.turn !== p.turn.id) allowCommands = false;
        current.current.turn = p.turn.id; current.current.busy = true; starting.current = false; setPreparing(false); setBusy(true);
      }
      if (event.method === "turn/completed") {
        if (current.current.turn && p.turn.id && p.turn.id !== current.current.turn) return;
        turnSucceeded = p.turn.status === "completed" && !p.turn.error;
        current.current.turn = null; current.current.busy = false; setBusy(false); setRequests([]);
        setItems(value => finishActivities(value, p.turn.status === "completed" ? "completed" : "interrupted"));
        if (p.turn.error) setError(p.turn.error.message ?? "Codex could not finish this turn.");
        changed.current();
      }
      if (event.method === "error") setError(p.error?.message ?? p.message ?? "Codex reported an error.");
      if (event.method === "turn/diff/updated") setDiff(p.diff ?? "");
      if (event.method === "item/started" || event.method === "item/completed") {
        const item = codexItem(p.item);
        if (item) { item.turnId = p.turnId ?? current.current.turn ?? undefined; item.timestamp ??= Date.now(); }
        if (item?.kind === "user") {
          item.clientId ??= pendingUser.current ?? undefined;
          if (item.clientId === pendingUser.current) pendingUser.current = null;
        }
        if (item) setItems(value => upsertItem(value, { ...item, ...(item.kind === "activity" && !item.status ? { status: event.method === "item/started" ? "running" : "completed" } : {}) }));
      }
      if (event.method === "item/agentMessage/delta" || event.method === "item/plan/delta") streamItems(value => appendItemText(value, p.itemId, p.delta));
      if (event.method === "item/commandExecution/outputDelta") streamItems(value => appendItemText(value, p.itemId, p.delta, "activity"));
      if (event.method === "item/reasoning/summaryTextDelta") streamItems(value => appendItemText(value, p.itemId, p.delta, "activity", "thinking"));
    } else {
      if (p.parent_tool_use_id) return;
      if (p.turnId && current.current.turn && p.turnId !== current.current.turn) return;
      // Claude can wake up to report the outcome of a background command.
      // Task status notifications by themselves aren't a new model turn.
      if (event.method === "claude/system" && p.subtype === "init" && !busy && p.turnId) {
        turnSucceeded = false;
        current.current.turn = p.turnId;
        current.current.busy = true;
        progress = { ...startProgress(), phase: "waiting" };
        setBusy(true);
      }
      if (event.method === "claude/cancelled") setItems(value => value.map(item =>
        item.kind === "user" && p.ids.includes(item.clientId ?? item.id) ? { ...item, delivery: "cancelled" } : item));
      if (event.method === "claude/stream_event") {
        const stream = p.event;
        if (screenStream && toolHandler.current && busy && current.current.thread && p.turnId === current.current.turn) {
          screenStream.receive(stream, toolAbort.current.signal, toolHandler.current, current.current.thread, designId);
        }
        if (stream.type === "message_start") current.current.stream = `stream:${p.uuid ?? crypto.randomUUID()}`;
        if (stream.type === "content_block_delta" && stream.delta.type === "text_delta") streamItems(value => appendItemText(value, current.current.stream, stream.delta.text));
      }
      if (event.method === "claude/assistant" || event.method === "claude/user") setItems(value => claudeMessage(event.method === "claude/assistant" ? value.filter(item => item.id !== current.current.stream) : value, { ...p, timestamp: p.timestamp ?? new Date().toISOString() }));
      if (event.method === "claude/assistant") {
        const used = claudeContext(p);
        if (used) replyModel = p.message.model;
        if (used) usage = { used, window: usage?.model === turnModel ? usage?.window : undefined, model: turnModel };
      }
      const result = event.method === "claude/result";
      if (result) {
        // Helper models are listed too. Only the replying model's window counts.
        const model = replyModel && Object.keys(p.modelUsage ?? {}).find(name => name.startsWith(replyModel!));
        if (usage && model) usage = { ...usage, window: p.modelUsage[model].contextWindow || undefined };
        screenStream?.clear();
        turnSucceeded = !p.followUpPending && !p.is_error && (!p.subtype || p.subtype === "success");
        setItems(value => finishActivities(value, p.is_error ? "failed" : "completed"));
        if (p.is_error && !stopped) setError(p.errors?.join("\n") || p.result || "Claude could not finish this turn.");
        changed.current();
      }
      // A background shell can outlive the reply by minutes. Idle is a
      // fallback for interrupted streams that never produced a result.
      if ((result && !p.followUpPending) || (event.method === "claude/idle" && busy) || event.method === "claude/error") {
        if (event.method === "claude/error") turnSucceeded = false;
        current.current.turn = null; current.current.busy = false; setBusy(false); setRequests([]);
        if (!result) setItems(value => finishActivities(value, event.method === "claude/error" ? "failed" : "interrupted"));
        if (event.method === "claude/error") setError(p.message);
      }
      if (event.method === "claude/tool_progress") setItems(value => {
        const old = value.find(item => item.id === p.tool_use_id);
        return old ? value : upsertItem(value, { id: p.tool_use_id, kind: "activity", ...toolPresentation(p.tool_name), text: "", status: "running" });
      });
    }
  };
  async function handleApproval(event: NativeEvent, id: string | number) {
    if (codingRequests.has(id)) setRequests(value => value.filter(request => request.id !== id));
    codingRequests.set(id, event);
    const action = await approvalAction(event, workspace);
    if (codingRequests.get(id) !== event) return;
    const preferences = readPreferences();
    const reason = declinedRequest(event, preferences);
    if (reason) {
      const denial = event.method === "claude/permission" ? { behavior: "deny", message: reason + " declined in Build settings." }
        : event.method === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" } : { decision: "decline" };
      void respond(id, denial, event);
      setError(reason + " declined in Build settings.");
      return;
    }
    if (action) approvalActions.set(event, action);
    const approval = automaticApproval(event, preferences);
    if (approval) {
      void respond(id, approval.result, event, approval.fullAccess);
      return;
    }
    setRequests(value => [...value.filter(request => request.id !== id), event]);
  }
  function dispose() {
    stopped = true; finishTurn();
    stopWatching?.();
    codingRequests.clear();
    history.listeners.delete(changedState);
    trackConversation(owner, provider, null);
    toolAbort.current.abort();
    current.current.generation++;
    const previous = connection.current; connection.current = null;
    listeners.clear();
    clearTimeout(streaming);
    return previous?.then(client => client.close()).catch(() => {});
  }
  async function client() {
    if (!connection.current) {
      const generation = current.current.generation;
      const epoch = ++connectionEpoch.current;
      toolCalls.current.clear();
      const promise = connectAgent(workspace, provider, event => {
        if (generation !== current.current.generation || epoch !== connectionEpoch.current) return;
        if (event.method === "build/disconnected") connectionEpoch.current++;
        if (event.method === "item/tool/call" && event.id !== undefined) {
          const key = String(event.id);
          if (toolCalls.current.has(key)) return;
          toolCalls.current.add(key);
          const signal = toolAbort.current.signal;
          const turnId = event.params.turnId ?? current.current.turn ?? undefined;
          const context = {
            signal, boardId, threadId: event.params.threadId ?? current.current.thread ?? undefined,
            turnId, toolCallId: key, designId, anchorItemId: [...items].reverse().find(item => item.turnId === turnId)?.id,
          };
          toolQueue.current = toolQueue.current.then(async () => {
            let success = true, result: unknown;
            try {
              signal.throwIfAborted();
              const { tool, arguments: args } = event.params;
              if (profile === "coding" && tool === "build_thread_read") {
                // Testers work independently, so they never see the other model's results.
                if (!busy || stopped || !matchesTurn(event) || turnMode === "verify") throw Error("Earlier messages are unavailable for this turn.");
                result = await readThread(args, [view(), peer?.view()].filter((entry): entry is HistoryView => !!entry));
                signal.throwIfAborted();
              } else if (!toolHandler.current) {
                throw new Error("Tool unavailable in this view.");
              } else if (profile === "coding") {
                if (!["build_browser", "build_device"].includes(tool) || !busy || stopped || !matchesTurn(event) || !current.current.thread ||
                    (!isCodingWriter(provider, turnMode) && turnMode !== "full") || readPreferences().network === "Decline") {
                  throw Error("Live testing is unavailable for this turn.");
                }
                result = await toolHandler.current(tool, args, {
                  ...context, deviceIds, threadId: provider + ":" + current.current.thread, isForeground: () => foreground, previewFullAccess: fullAccess && turnMode === "full",
                });
                signal.throwIfAborted();
              } else if (profile === "design" && ((tool === "design_read_canvas" && args?.section === "references") || ["design_sample_colors", "design_choose_3d_asset"].includes(tool))) {
                const threadId = context.threadId ?? current.current.thread;
                if (!threadId || threadId !== current.current.thread) throw new Error("Design conversation unavailable.");
                const referenceImages = await designReferences(threadId, signal);
                const designPrompt = [...items].reverse().find(item => item.kind === "user")?.text;
                result = await toolHandler.current(tool, args, { ...context, threadId, referenceImages, designPrompt });
              } else {
                result = await toolHandler.current(tool, args, { ...context, userText: latestRequest() });
              }
            } catch (error) { success = false; result = { error: String(error) }; }
            finally { if (event.params.tool === "design_create_screen" && signal === toolAbort.current.signal) screenStream?.clear(); }
            if (generation !== current.current.generation || epoch !== connectionEpoch.current) return;
            const image = success && profile === "coding" && event.params.arguments?.action === "screenshot"
              ? (result as { imageUrl?: string })?.imageUrl : undefined;
            const contentItems = image?.startsWith("data:image/png;base64,")
              ? [{ type: "inputImage", imageUrl: image }] : [{ type: "inputText", text: JSON.stringify(result) }];
            await (await promise).respond(event.id!, { success, contentItems });
          }).catch(error => { if (generation === current.current.generation) setError(String(error)); });
          return;
        }
        onEvent(event);
      }, profile, preferredSession ?? current.current.thread ?? undefined);
      connection.current = promise;
      void promise.catch(() => { if (connection.current === promise) connection.current = null; });
    }
    return connection.current;
  }
  async function perform(action: (client: AgentConnection, valid: () => boolean) => Promise<void>) {
    if (operation.current) return false;
    operation.current = true; setWorking(true); setError("");
    const generation = current.current.generation;
    const valid = () => generation === current.current.generation;
    try { const c = await client(); if (!valid()) return false; await action(c, valid); return valid(); }
    catch (cause) { if (valid()) setError(String(cause)); return false; }
    finally { if (valid()) { operation.current = false; setWorking(false); } }
  }
  // Later messages don't change a view, so it is safe to read during a turn.
  function view(): HistoryView | undefined {
    const { thread } = current.current, loaded = { items, summary }, cursor = turnsCursor;
    if (!thread || !items.length) return;
    return { ...loaded, provider, read: async found => cursor && !found?.(loaded.items)
      ? earlierHistory(await client(), provider, thread, loaded, cursor, found) : { ...loaded, complete: true } };
  }
  let transfer: ConversationRecord[] = [];
  let beforeTransfer: AgentItem[] | undefined;
  let previousThreadId: string | undefined;
  function continueFrom(previous: AgentItem[], sourceThreadId?: string) {
    previousThreadId = sourceThreadId;
    beforeTransfer ??= items;
    const known = new Set(beforeTransfer.map(item => item.id));
    transfer = conversationRecords(previous.filter(item => !known.has(item.id) && item.kind !== "activity"));
    const own = new Map(items.map(item => [item.id, item]));
    // Native fork and usage IDs only belong to their original provider.
    setItems(previous.map(item => own.get(item.id) ?? { ...item, turnId: undefined, messageId: undefined }));
  }
  function selectedDevices(text: string, files: Attachment[]) {
    if (profile !== "coding" || !text.includes("@Devices/")) return [];
    const picked = new Map(files.filter(file => file.reference?.category === "Devices").map(file => [file.name, file.reference!.id]));
    const names = mentionRanges(text).map(({ start, end }) => text.slice(start, end)).filter(name => name.startsWith("@Devices/"));
    return [...new Set(names.map(name => picked.get(name) ?? name))];
  }
  async function loadPicked(files: Attachment[], model?: string, progress?: (label: string) => void) {
    const { signal } = toolAbort.current;
    if (files.some(file => file.reference?.category === "Skills")) files = await loadSelectedSkills(workspace, files);
    if (files.some(file => file.reference?.category === "Context")) {
      if (!history.load) throw new Error("Coding chats can’t be added to this chat. Remove the mention and try again.");
      files = await history.load(files, { provider, model, signal, progress, notice: message => { if (!signal.aborted) setError(message); } });
    }
    return files;
  }
  async function send(text: string, attachments: Attachment[], settings: TurnSettings, accepted?: (id: string, turn: string, client: string) => void, submittedAt = Date.now(), handoff?: Handoff) {
    if (current.current.busy || operation.current) return false;
    allowCommands = false;
    boardId = openBoard;
    if (profile === "coding" && provider === "claude") {
      settings = { ...settings, mode: claudeTurnMode(settings.mode, text) };
    }
    const changeAccess = loadedAccess !== accessFor(settings.mode);
    deviceIds = selectedDevices(text, attachments);
    turnMode = settings.mode;
    turnModel = settings.model;
    if (profile === "coding") toolCalls.current.clear();
    stopped = false; turnSucceeded = false;
    toolAbort.current.abort(); toolAbort.current = new AbortController();
    progress = startProgress();
    const messageId = crypto.randomUUID();
    if (provider === "claude") current.current.turn = messageId;
    const generation = current.current.generation;
    pendingPromptAt = submittedAt;
    pendingUser.current = messageId;
    starting.current = true; setPreparing(true);
    current.current.busy = true; setBusy(true); setDiff(""); setRequests([]);
    appendPrompt(text, attachments, messageId);
    const sent = await perform(async (c, valid) => {
      if (attachments.some(file => file.reference)) {
        attachments = await loadPicked(attachments, settings.model, label => { progress = { ...startProgress(), label }; changedState(); });
        if (!valid()) return;
        progress = startProgress();
        changedState();
      }
      const earlier = async (session: string | null): Promise<Transfer | undefined> => {
        const budget = transferBudget(provider, usage, settings.model, text, attachments);
        return handoff ? handoff.prepare(session, budget) : conversationTransfer(transfer, providerName(otherProvider(provider)), budget);
      };
      const include = (history?: Transfer) => {
        if (history) attachments = [...attachments, { id: messageId, name: "Previous conversation", context: history.text, history: true }];
      };
      let thread = current.current.thread;
      const existing = !!thread;
      if (provider === "codex" && !thread) {
        const result = await c.request("thread/start", settings);
        if (!valid()) return;
        loadedAccess = accessFor(settings.mode);
        thread = result.thread.id; current.current.thread = thread; current.current.loadedConnection = c.id; setSessionId(thread);
      }
      if (provider === "codex" && thread && (current.current.loadedConnection !== c.id || changeAccess && existing)) {
        await c.request("thread/resume", { ...settings, threadId: thread, resetAccess: changeAccess, sharedHistory: !!peer });
        if (!valid()) return;
        loadedAccess = accessFor(settings.mode);
        current.current.loadedConnection = c.id;
      }
      const history = await earlier(thread);
      if (!valid()) return;
      if (provider === "codex") {
        // Codex can take earlier messages as real history. Otherwise they go with the prompt.
        const added = history && handoff && await c.request("thread/inject_items", { threadId: thread, messages: history.messages }).then(() => true, () => false);
        // The session keeps them even if this turn is stopped before it starts.
        if (added) handoff!.delivered(thread!);
        else include(history);
        if (!valid()) return;
        const designContext = profile === "design" && toolHandler.current ? await designTurnContext(toolHandler.current, { signal: toolAbort.current.signal, threadId: thread ?? undefined, previousThreadId, designId, designPrompt: text }, text, attachments, provider) : undefined;
        toolAbort.current.signal.throwIfAborted();
        if (!valid()) return;
        const result = await c.request("turn/start", { ...settings, denyNetwork: profile === "coding" && readPreferences().network === "Decline", designContext, clientUserMessageId: messageId, effort: settings.effort || null, threadId: thread, input: codexInput(text, attachments) });
        if (valid()) {
          if (current.current.busy) current.current.turn = result.turn.id;
          if (lost && preferredSession) handoff?.replaced(preferredSession, thread!);
          accepted?.(thread!, result.turn.id, messageId);
          handoff?.delivered(thread!);
        }
      } else {
        include(history);
        if (c.refreshBeforeQuery) {
          // Ignore only the retiring connection's events. The worker rejects
          // shutdown if a turn is running. Never replay a submitted prompt.
          connectionEpoch.current++;
          connection.current = null;
          current.current.loadedConnection = 0;
          try { await c.request("build/shutdown"); }
          finally { await c.close(); }
          if (!valid()) return;
          c = await client();
          if (!valid()) return;
          if (c.refreshBeforeQuery) throw new Error("The Claude runtime is out of date. Update Build and reopen this conversation.");
        }
        const newSessionId = thread ? undefined : crypto.randomUUID();
        const queryThread = thread ?? newSessionId!;
        const designContext = profile === "design" && toolHandler.current ? await designTurnContext(toolHandler.current, { signal: toolAbort.current.signal, threadId: queryThread, previousThreadId, designId, designPrompt: text }, text, attachments, provider) : undefined;
        toolAbort.current.signal.throwIfAborted();
        if (!valid()) return;
        current.current.thread = queryThread;
        try {
          const result = await c.request("query", { ...settings, denyNetwork: profile === "coding" && readPreferences().network === "Decline", designContext, messageId, sharedHistory: !!peer, sessionId: thread, newSessionId, content: claudeContent(text, attachments) });
          if (!valid()) return;
          current.current.thread = result.sessionId; current.current.loadedConnection = c.id; setSessionId(result.sessionId);
          if (lost && preferredSession) handoff?.replaced(preferredSession, result.sessionId);
          accepted?.(result.sessionId, messageId, messageId);
          handoff?.delivered(result.sessionId);
        } catch (error) { current.current.thread = thread; current.current.turn = null; throw error; }
      }
    });
    if (generation === current.current.generation) {
      pendingPromptAt = 0;
      if (sent) {
        lastPromptAt = submittedAt; transfer = []; beforeTransfer = undefined; previousThreadId = undefined;
        if (lost) { lost = false; preferredSession = undefined; }
      }
      starting.current = false; setPreparing(false);
      setItems(value => messageDelivery(value, messageId, sent ? "sent" : "failed"));
      if (!sent) { pendingUser.current = null; current.current.turn = null; current.current.busy = false; setBusy(false); }
    }
    return sent;
  }
  function canFollowUp() {
    return busy && !working && !stopped && !sendingFollowUp && !!current.current.thread && !!current.current.turn;
  }
  // Pin the input to this exact turn, even if loading a referenced skill takes
  // long enough for the agent to finish. Never start a replacement turn on failure.
  async function sendFollowUp(text: string, attachments: Attachment[]) {
    const { thread, turn, generation } = current.current;
    const connected = connection.current;
    if (!thread || !turn || !connected || !canFollowUp() || (!text.trim() && !attachments.length)) return false;
    const id = crypto.randomUUID();
    const submittedAt = Date.now(), board = openBoard;
    sendingFollowUp = true;
    setError("");
    appendPrompt(text, attachments, id, provider === "codex" ? turn : id);
    try {
      const c = await connected;
      const ended = () => stopped || !busy || current.current.turn !== turn || current.current.thread !== thread || connection.current !== connected;
      attachments = await loadPicked(attachments, turnModel).catch(cause => {
        // Loading is cancelled along with the turn. Report the actual reason.
        if (ended()) return attachments;
        throw cause;
      });
      if (ended()) throw new Error("This turn has ended. Send your follow-up as a new message.");
      await c.request("turn/steer", {
        threadId: thread, expectedTurnId: turn, clientUserMessageId: id,
        input: provider === "codex" ? codexInput(text, attachments) : claudeContent(text, attachments),
      });
      if (generation !== current.current.generation || current.current.thread !== thread) return false;
      const selected = selectedDevices(text, attachments);
      if (selected.length) deviceIds = selected;
      boardId = board;
      lastPromptAt = Math.max(lastPromptAt, submittedAt);
      setItems(value => messageDelivery(value, id, "sent"));
      return true;
    } catch (cause) {
      if (generation === current.current.generation && current.current.thread === thread) {
        setItems(value => messageDelivery(value, id, "failed"));
        setError(String(cause));
      }
      return false;
    } finally { sendingFollowUp = false; changedState(); }
  }
  async function stop() {
    stopped = true;
    changedState();
    allowCommands = false;
    toolAbort.current.abort();
    if (starting.current) {
      // Cancel startup immediately; its late response must never submit a turn.
      const messageId = pendingUser.current;
      current.current.generation++;
      current.current.busy = false; current.current.turn = null;
      pendingPromptAt = 0;
      starting.current = false; operation.current = false; pendingUser.current = null;
      const previous = connection.current; connection.current = null;
      void previous?.then(async c => { try { await c.request("build/cancel"); } finally { await c.close(); } }).catch(() => {});
      setBusy(false); setWorking(false); setPreparing(false); setRequests([]);
      if (messageId) setItems(value => messageDelivery(value, messageId, "cancelled"));
      return;
    }
    // App-server can acknowledge turn/start just before the turn becomes interruptible.
    const generation = current.current.generation;
    try {
      const c = await client();
      if (provider === "claude") { await c.request("interrupt"); return; }
      for (let attempt = 0; attempt < 10; attempt++) {
        if (generation !== current.current.generation || !current.current.busy) return;
        if (current.current.turn) {
          try {
            await c.request("turn/interrupt", { threadId: current.current.thread, turnId: current.current.turn });
            return;
          } catch (cause) { if (!String(cause).includes("no active turn")) throw cause; }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (current.current.busy) setError("The turn is still starting. Try Stop again.");
    } catch (cause) { if (generation === current.current.generation) setError(String(cause)); }
  }

  async function loadHistory(more = false, background = false) {
    if ((more && !history.cursor) || (history.loading && (more || background))) return;
    const generation = current.current.generation, request = ++history.request;
    const valid = () => generation === current.current.generation && request === history.request;
    history.loading = true; history.notify();
    try {
      const c = await client();
      if (!valid()) return;
      const result = await c.request(provider === "codex" ? "thread/list" : "sessions/list", { cursor: more ? history.cursor : null });
      if (!valid()) return;
      const entries: Conversation[] = provider === "codex" ? result.data.map((t: any) => ({ provider, id: t.id, title: visiblePrompt(t.name || t.preview || "Untitled conversation", true), updated: t.updatedAt * 1000 })) : result.sessions.map((t: any) => ({ provider, id: t.sessionId, title: visiblePrompt(t.summary || "Untitled conversation", true), updated: t.lastModified }));
      // A refresh keeps the pages already listed. Loading more always moves on.
      const keepPages = background && !more && history.paged && result.nextCursor != null;
      const byId = new Map<string, Conversation>();
      if (more || keepPages) for (const row of history.rows) byId.set(row.id, row);
      for (const row of entries) if (!more || !byId.has(row.id)) byId.set(row.id, row);
      history.rows = [...byId.values()].sort((a, b) => b.updated - a.updated);
      if (!keepPages) {
        history.cursor = more && result.nextCursor === history.cursor ? null : result.nextCursor ?? null;
        history.paged = more;
      }
    } catch (cause) { if (valid() && !background) setError(String(cause)); }
    finally { if (request === history.request) { history.loading = false; history.notify(); } }
  }
  async function deleteConversation(id: string) {
    if (current.current.busy || id === current.current.thread) return false;
    return perform(async (c, valid) => {
      await c.request(provider === "codex" ? "thread/delete" : "session/delete", provider === "codex" ? { threadId: id } : { sessionId: id });
      clearRequestBoundaries(id);
      if (profile === "coding") {
        try { forgetConversation(workspace, provider + ":" + id); }
        catch { setError("Could not remove the deleted chat’s saved approvals."); }
      }
      if (!valid()) return;
      history.request++;
      history.rows = history.rows.filter(entry => entry.id !== id);
      await loadHistory();
    });
  }
  function restoreRuntime(state: any) {
    if (!state || !state.threadId || starting.current && !state.busy) return;
    if (state.threadId === preferredSession) loadedAccess = accessFor(state.approvalMode);
    if (state.threadId === preferredSession && state.busy === true) {
      current.current.thread = state.threadId;
      turnMode = state.approvalMode ?? "";
    }
    current.current.turn = state.turnId ?? null;
    current.current.busy = state.busy === true;
    if (current.current.busy && !progress) progress = { ...startProgress(), phase: "waiting" };
    setBusy(current.current.busy);
    if (typeof state.error === "string") setError(state.error);
  }
  async function readHistory(c: AgentConnection, thread: string, more: boolean, valid: () => boolean) {
    const cursor = more ? turnsCursor : null;
    const page = await historyPage(c, provider, thread, cursor);
    if (!valid()) return;
    if (!more) {
      summary = undefined;
      if (page.used) usage = { used: page.used };
    }
    summary ??= page.summary;
    const transcript = mergeEarlier(restoreRequestBoundaries(page.items, thread), more ? items : []);
    // Publish the cursor and the prepended rows in a single snapshot.
    turnsCursor = page.cursor === cursor ? null : page.cursor;
    loadingEarlier = false;
    // A reattached worker knows the original turn even when Claude assigns
    // separate message IDs to its follow-ups. Don't infer across missing pages.
    const turn = current.current.turn;
    if (busy && turn) {
      const first = transcript.findIndex(item => item.kind === "user" && item.turnId === turn);
      if (first >= 0) {
        for (let i = first + 1; i < transcript.length; i++) {
          if (transcript[i].kind === "user") transcript[i] = { ...transcript[i], followUp: true };
        }
      }
    }
    setItems(transcript);
  }
  let loadingEarlier = false;
  async function moreMessages() {
    const thread = current.current.thread;
    if (!thread || !turnsCursor || loadingEarlier || operation.current) return;
    const generation = current.current.generation;
    const valid = () => generation === current.current.generation && current.current.thread === thread;
    loadingEarlier = true;
    changedState();
    try {
      const c = await client();
      if (valid()) await readHistory(c, thread, true, valid);
    } catch (cause) { if (valid()) setError(String(cause)); }
    finally { loadingEarlier = false; changedState(); }
  }
  async function resume(id: string, settings?: TurnSettings) {
    if (current.current.thread === id && current.current.loadedConnection) return true;
    if (current.current.busy) return false;
    preferredSession = id;
    const restored = perform(async (c, valid) => {
      let previewPending = false;
      if (provider === "codex") {
        // The caller may be switching from a different conversation.
        const mode = profile === "coding"
          ? codingMode(provider, { fileAccess: readPreferences().fileAccess, plan: settings?.mode === "plan" }, permission)
          : settings?.mode;
        const resumed = await c.request("thread/resume", { ...settings, mode, threadId: id, sharedHistory: !!peer });
        previewPending = resumed?.previewPending === true;
        if (valid()) loadedAccess = accessFor(resumed?.runtimeState?.approvalMode ?? mode);
      }
      if (!valid()) return;
      // If loading history fails, the next send must reopen the previous thread.
      current.current.loadedConnection = 0;
      await readHistory(c, id, false, valid);
      if (!valid()) return;
      current.current.thread = id; current.current.loadedConnection = previewPending ? 0 : c.id; setSessionId(id); setDiff("");
    });
    void restored.then(ok => { lost = !ok && missingSession.test(error); });
    // The desktop worker replays pending design tools during thread/resume,
    // before thread/turns/list returns the original image attachments.
    if (profile === "design") toolQueue.current = Promise.all([toolQueue.current, restored]).then(() => {});
    return restored;
  }
  async function branch(item: AgentItem, settings: TurnSettings) {
    const source = current.current.thread;
    if (!source || current.current.busy || (provider === "codex" ? !item.turnId : !item.messageId)) return false;
    return perform(async (c, valid) => {
      const result = provider === "codex"
        ? await c.request("thread/fork", { ...settings, threadId: source, lastTurnId: item.turnId })
        : await c.request("session/fork", { sessionId: source, messageId: item.messageId });
      if (!valid()) return;
      if (provider === "codex") loadedAccess = accessFor(settings.mode);
      const id = provider === "codex" ? result.thread.id : result.sessionId;
      current.current.loadedConnection = 0;
      await readHistory(c, id, false, valid);
      if (!valid()) return;
      current.current.thread = id; current.current.turn = null; current.current.loadedConnection = c.id;
      approvalRoot = undefined;
      lastPromptAt = 0;
      setSessionId(id); setRequests([]); setDiff("");
      void loadHistory(false, true);
    });
  }
  function matchesTurn(request: NativeEvent) {
    return (!request.params.turnId || request.params.turnId === current.current.turn)
      && (!request.params.threadId || request.params.threadId === current.current.thread);
  }
  function automaticApproval(request: NativeEvent, preferences: Preferences) {
    if (!busy || stopped || !matchesTurn(request) || deciding.has(request)) return;
    if (fullAccess && (canChangeAccess() || turnMode === "full") && !fullAccessBlocked(provider, preferences)) {
      const result = fullAccessApproval(request);
      if (result) return { result, fullAccess: true };
    }
    const action = reusable(request, preferences), thread = approvalThread();
    if (action && thread && approved(workspace, thread, action)) return { result: approvalResult(request, true), fullAccess: false };
  }
  // A grant can arrive while several tools (or another chat) are already waiting.
  // Claim pending requests synchronously so overlapping notifications cannot reply twice.
  function applyPendingApprovals() {
    if (!requests.length) return;
    const preferences = readPreferences();
    const remaining: NativeEvent[] = [];
    for (const request of requests) {
      const approval = !declinedRequest(request, preferences) && automaticApproval(request, preferences);
      if (approval) void respond(request.id!, approval.result, request, approval.fullAccess);
      else remaining.push(request);
    }
    if (remaining.length !== requests.length) setRequests(remaining);
  }
  function setFullAccess(granted: boolean) {
    if (profile !== "coding" || fullAccess === granted) return;
    fullAccess = granted;
    if (granted) applyPendingApprovals();
  }
  const decide: Decide = async (request, decision) => {
    if (!requests.includes(request) || deciding.has(request) || request.id === undefined || !matchesTurn(request)) return;
    const action = reusable(request), thread = approvalThread();
    if (!action || !thread || (decision !== "decline" && declinedRequest(request, readPreferences()))) {
      setError("The permissions for this request have changed. Review the request again.");
      return;
    }
    const lasting = decision === "conversation" || decision === "project";
    const ok = await respond(request.id, lasting && action.session || approvalResult(request, decision !== "decline"));
    if (ok && lasting && !action.session) {
      try { remember(workspace, decision === "conversation" ? thread : null, action); }
      catch { setError("Allowed once. Build could not save this approval."); }
    }
  };
  async function allowAllCommands(request: NativeEvent) {
    if (!busy || !requests.includes(request) || !matchesTurn(request) || !commandApproval(request)) return;
    const preferences = readPreferences();
    const pending = requests.filter(item => matchesTurn(item) && commandApproval(item) && !declinedRequest(item, preferences));
    if (!pending.includes(request)) return;
    allowCommands = true;
    setRequests(requests.filter(item => !pending.includes(item)));
    await Promise.all(pending.map(item => respond(item.id!, commandApproval(item), item)));
  }
  async function respond(id: string | number, result: unknown, automatic?: NativeEvent, requireFullAccess = false) {
    const pending = automatic ?? codingRequests.get(id);
    if (pending && deciding.has(pending)) return false;
    if (pending) deciding.add(pending);
    const generation = current.current.generation;
    const stillPending = () => generation === current.current.generation &&
      (!pending || profile !== "coding" || codingRequests.get(id) === pending);
    try {
      const c = await client();
      if (!stillPending()) return false;
      if (requireFullAccess && (!fullAccess || stopped)) throw new Error("Full access is no longer active.");
      await c.respond(id, result, requireFullAccess);
      if (generation !== current.current.generation) return false;
      if (pending && codingRequests.get(id) === pending) codingRequests.delete(id);
      if (requests.length) setRequests(value => value.filter(request => pending ? request !== pending : request.id !== id));
      return true;
    } catch (cause) {
      if (!stillPending()) return false;
      if (automatic && current.current.busy && !stopped && matchesTurn(automatic)) {
        allowCommands = false;
        setRequests(value => [...value.filter(request => request.id !== id), automatic]);
      }
      setError(String(cause));
    } finally { if (pending) deciding.delete(pending); }
  }
  const loadImageView: LoadImageView = async (callId, path) => {
    const threadId = current.current.thread, pending = connection.current;
    if (provider !== "codex" || !threadId || !pending) return null;
    const c = await pending;
    if (threadId !== current.current.thread || pending !== connection.current) return null;
    const url = await c.request<string | null>("thread/imageView", { threadId, callId });
    if (url) return { url };
    // Older histories may keep only a path. Use the same scoped reader as
    // the editor and distinguish the current file from the original result.
    const imagePath = agentImagePath(workspace, path);
    if (!imagePath) return null;
    return { url: await readWorkspaceImage(workspace, imagePath), currentFile: true };
  };
  const loadTokenUsage = async (turnId: string): Promise<ResearchTokenUsage> => {
    const threadId = current.current.thread;
    const generation = current.current.generation;
    const pending = connection.current;
    if (!threadId || !pending) throw new Error("Open a conversation first.");
    const c = await pending;
    if (generation !== current.current.generation || threadId !== current.current.thread) throw new Error("Conversation changed.");
    if (provider === "claude") return c.request<ResearchTokenUsage>("session/tokenUsage", { sessionId: threadId, messageId: turnId });
    return c.request<ResearchTokenUsage>(profile === "coding" ? "thread/tokenUsage" : "research/tokenUsage", { threadId, turnId });
  };
  async function downloadConversation() {
    const threadId = current.current.thread;
    const pending = connection.current;
    if (profile === "coding" || !threadId || !pending) throw new Error("Open an assistant conversation first.");
    const snapshot = [...items], cursor = turnsCursor;
    await downloadResearchConversation(await pending, threadId, snapshot, cursor, profile === "design" ? "Design AI" : "Research AI", provider);
  }
  let snapshotRevision = -1;
  let snapshot: ReturnType<typeof readSnapshot>;
  function readSnapshot() { return { lastPromptAt: pendingPromptAt || lastPromptAt, progress, verifying: busy && turnMode === "verify", canChangeAccess: canChangeAccess(), canFollowUp: canFollowUp(), contextSessionId: previousThreadId ?? sessionId, transferPending: transfer.length > 0, permission, items, requests, history: history.rows, historyCursor: history.cursor, historyLoading: history.loading, turnsCursor, loadingEarlier, busy, working, preparing, error, sessionId, diff }; }
  return {
    history,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot() { if (snapshotRevision !== revision) { snapshot = readSnapshot(); snapshotRevision = revision; } return snapshot; },
    updateCallbacks(files: () => void, tools?: AgentToolHandler, selected = true, board?: string) {
      changed.current = files;
      openBoard = board;
      toolHandler.current = tools;
      foreground = selected;
    },
    dispose,
    connect: client,
    async destroy() { if (connection.current) await (await connection.current).request("build/shutdown"); await dispose(); },
    identity: () => sessionId ?? preferredSession,
    lost: () => lost,
    view,
    setPeer(source: HistorySource | undefined) { peer = source; },
    continueFrom,
    approvalThread, completedTurn, setFullAccess,
    setApprovalRoot(root: string | undefined) { approvalRoot = root; },
    actions: { decide, reusable, send, sendFollowUp, stop, setPermission, loadHistory, deleteConversation, resume, branch, respond, allowAllCommands, setError, loadTokenUsage, downloadConversation,
      loadImageView, moreMessages },
  };
}
function ref<T>(current: T) { return { current }; }
// How Claude's SDK adapter and Codex report a conversation they no longer store.
const missingSession = /no longer exists|thread not (?:loaded|found)|no rollout found/i;
