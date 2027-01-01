import { codingSessionFrom, unlinkedCodingSessions, type CodingSession, type StartCodingSession } from "../../services/researchAI/codingSession";
import { useCodingSessionStarter } from "../../hooks/useCodingSessionStarter";
import { useCodingChats, useShareCodingChats } from "../../hooks/useCodingChats";
import type { ChatList, CodingChatStore } from "../../services/chat/codingChats";
import HistoryEdge from "./HistoryEdge";
import { hasMention, resolveContext, withoutMentionNames, type ContextSources } from "../../services/chat/workspaceContext";
import { useContextMentions } from "../../hooks/useContextMentions";
import { useCopyChatContext } from "../../hooks/useCopyChatContext";
import ContextMentions, { MentionHighlights } from "./ContextMentions";
import { addReference } from "../../services/chat/codeContext";
import { linkedPlan } from "../../services/designAI/direction";
import { directionTranscript, modelActivityItems } from "../../services/designAI/transcript";
import DesignModelPicker from "../designs/DesignModelPicker";
import DesignDirectionPicker, { type DesignDirectionUI } from "../designs/DesignDirectionPicker";
import { agentFileTarget, type AgentFileTarget } from "../../services/chat/fileLinks";
import WorkspaceSelect from "./WorkspaceSelect";
import ChatPermissions from "./ChatPermissions";
import AgentMessages, { AgentWorking } from "./AgentMessages";
import { AgentMarkdownImages } from "./AgentMessageImages";
import AgentApproval from "./AgentApproval";
import AgentRecentActivities from "./AgentRecentActivities";
import AgentSessions from "./AgentSessions";
import { useHarnessModels } from "../../hooks/useHarnessModels";
import { useCodexAuth } from "../../hooks/useCodexAuth";
import { useClaudeAuth } from "../../hooks/useClaudeAuth";
import { useChatScroll } from "../../hooks/useChatScroll";
import { useAgentSession } from "../../hooks/useAgentSession";
import { useAutoSizeTextarea } from "../../hooks/useAutoSizeTextarea";
import { useChatImageAttachments } from "../../hooks/useChatImageAttachments";
import { useVoiceDictation } from "../../hooks/useVoiceDictation";
import { useResearchDownload } from "../../hooks/useResearchDownload";
import { appendDictation } from "../../services/voice/recording";
import VoiceDictation from "./VoiceDictation";
import WorkspaceNotice from "./WorkspaceNotice";
import { useModelRouting } from "../../hooks/useModelRouting";
import { directModelRequest, needsRouting, providerAddress, routedTurn, type ModelRoute } from "../../services/chat/modelRouting";
import { providerName } from "../../services/chat/codingThreads";
import { assignments, assignmentLabel, workflowFor, type Workflow } from "../../services/chat/delegation";
import { modelKey, resolveModelSelection, usesFastMode, type FastModeChoices } from "../../services/chat/models";
import ChatModelSelect from "./ChatModelSelect";
import { agentReview, type AgentReview } from "../../services/chat/review";
import { type ResearchSource, type Attachment, type Provider } from "../../services/chat/native";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { ArrowLeft, ArrowUp, AtSign, Download, FolderOpen, LoaderCircle, Maximize2, Minimize2, Minus, Palette, PanelRight, PanelRightClose, Paperclip, SquarePen, X } from "lucide-react";
import "./WorkspaceChat.css";
import ResearchIcon from "../research/ResearchIcon";
import type { PreviewToolHandler } from "../../services/browserPreview";
import type { ResearchToolHandler } from "../../services/researchAI/artifacts";

import { codingMode, codingInstructions, fullAccessBlocked, withFullAccess, type CodingPermission } from "../../services/settings/agent";
import type { Duration } from "../../services/settings/approvals";
import { readPreferences } from "../../services/settings/preferences";
import { chatFullscreenShortcut, displayKeys } from "../../services/settings/shortcuts";
import { updatePreferences, usePreference } from "../../hooks/usePreferences";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const fullscreenKeys = displayKeys(chatFullscreenShortcut, mac).join("+");


export type WorkspaceChatProps = {
  contextRef?: Ref<(file: Attachment) => void>;
  contextDrop?: boolean;
  sources: ContextSources;
  onAttachContext?: () => void;
  historyRequest?: number;
  /** The coding chats, which Research AI can add to its messages. */
  codingChats?: CodingChatStore;
  /** Starts coding chats for Research AI. */
  sessionStarter?: Ref<StartCodingSession>;
  /** The chat to open. A new object opens it again. */
  sessionRequest?: CodingSession;
  onOpenCodingSession?: (session: CodingSession) => void;
  collapseSessionsByDefault?: boolean;
  workspace: string; projectName: string; activeFile: string | null; hasUnsavedFiles: () => boolean;
  onFilesChanged: () => void; onClose: () => void; onOpenFile: (file: AgentFileTarget) => void; onReviewChanges: (review: AgentReview, provider: string) => void; visible?: boolean;
  design?: boolean; designId?: string; designDirections?: DesignDirectionUI; research?: boolean; researchBoardId?: string; onPreviewTool?: PreviewToolHandler; onResearchTool?: ResearchToolHandler; onOpenResearchSource: (source: ResearchSource) => void;
  fullscreen: boolean; onToggleFullscreen: () => void; fullscreenDisabled?: boolean;
};

export default function WorkspaceChat({ sources, contextRef, contextDrop, onAttachContext, historyRequest, codingChats, sessionStarter, sessionRequest, onOpenCodingSession, collapseSessionsByDefault = false, workspace, projectName, activeFile, hasUnsavedFiles, onFilesChanged, onClose, onOpenFile, onReviewChanges, visible = true, research = false, design = false, designId, designDirections, researchBoardId, onResearchTool, onPreviewTool, onOpenResearchSource, fullscreen, onToggleFullscreen, fullscreenDisabled }: WorkspaceChatProps) {
  const assistant = research || design;
  const assistantName = design ? "Design" : "Research";
  const fullscreenLabel = assistant
    ? fullscreen ? `Exit ${assistantName.toLowerCase()} fullscreen` : `Expand ${assistantName.toLowerCase()} fullscreen`
    : fullscreen ? "Restore Coding Agent to sidebar" : "Expand Coding Agent to full screen";
  const profile = design ? "design" : research ? "research" : "coding";
  const harness = useHarnessModels(visible);
  const codexAuth = useCodexAuth();
  const claudeAuth = useClaudeAuth();
  const voiceEnabled = codexAuth.account.connected || claudeAuth.account.connected;
  const provider = harness.model?.provider ?? harness.selectedProvider ?? "codex";
  const shared = useCodingChats(research ? codingChats : undefined);
  const agent = useAgentSession(workspace, provider, onFilesChanged, visible, profile, onPreviewTool ?? onResearchTool, researchBoardId, designId, shared?.read);
  useShareCodingChats(assistant ? undefined : codingChats, agent);
  const preferredApproval = usePreference("approvalDuration");
  function preferApproval(approvalDuration: Duration) {
    if (!updatePreferences({ approvalDuration })) agent.setError("Build could not save the preferred approval duration.");
  }
  const pendingRequest = agent.requests.length === 1 ? agent.requests[0] : undefined;
  const pendingAction = pendingRequest && agent.reusable(pendingRequest);
  const router = useModelRouting(workspace, agent.currentId, visible, harness.model ? modelKey(harness.model) : "");
  const { access } = agent;
  const toolsDisabled = agent.busy || agent.working || router.routing || access.changing;
  const [turnEffort, setTurnEffort] = useState<string>();
  const [fastProviders, setFastProviders] = useState<FastModeChoices>({});
  useEffect(() => {
    const reset = () => setFastProviders({});
    reset();
    window.addEventListener("build-agent-auth-changed", reset);
    return () => window.removeEventListener("build-agent-auth-changed", reset);
  }, [workspace, profile, designId]);
  const fileAccess = usePreference("fileAccess");
  const plan = usePreference("plan");
  const [planning, setPlanning] = useState(plan);
  const liveAccess = agent.canChangeAccess && !agent.testing.length && !router.routing && !access.changing;
  const mode = assistant ? profile : codingMode(provider, { plan: planning, fileAccess }, agent.permission);
  const { draft, setDraft, attachments, setAttachments, routing, setRouting, draftRevision } = agent.composer;
  const typed = useMemo(() => withoutMentionNames(draft, attachments), [draft, attachments]);
  const automatic = useMemo(() => !agent.busy && !assistant && !planning && !routing && needsRouting(typed, harness.models),
    [agent.busy, assistant, planning, routing, typed, harness.models]);
  const codexModel = usePreference("codexModel"), claudeModel = usePreference("claudeModel");
  const preferredEffort = usePreference("effort");
  const choices = useMemo(() => automatic && harness.model ? {
    selected: harness.model, models: harness.models, effort: preferredEffort, defaults: { claude: claudeModel, codex: codexModel },
  } : undefined, [automatic, harness.model, harness.models, preferredEffort, claudeModel, codexModel]);
  const addressed = useMemo(() => choices && directModelRequest(typed, choices), [typed, choices]);
  // Preview the draft's model without changing the conversation while typing.
  const draftHarness = addressed?.model && addressed.model !== harness.model
    ? { ...harness, ...resolveModelSelection([addressed.model], modelKey(addressed.model), preferredEffort) }
    : harness;
  const draftProvider = draftHarness.model?.provider ?? provider;
  const sharing = draftProvider === provider ? agent.transferPending : agent.currentId && agent.currentProvider !== draftProvider;
  const blocked = fullAccessBlocked(draftProvider, { fileAccess, network: usePreference("network"), install: usePreference("install") });
  const locked = !assistant && draftProvider === "codex" && fileAccess === "Read only";
  async function changePermission(permission: CodingPermission | "full") {
    const enable = permission === "full";
    if (enable && blocked) return;
    if (enable !== access.grants[draftProvider] && !await access.change(draftProvider, enable)) return;
    if (agent.busy) return;
    if (permission === "read-only" || enable) setPlanning(false);
    // A manual permission change belongs to the model shown in the picker.
    if (draftProvider !== provider && draftHarness.model) {
      const target = agent.switchProvider(draftProvider);
      harness.selectModel(modelKey(draftHarness.model));
      target.actions.setPermission(enable ? "ask" : permission);
    } else agent.setPermission(enable ? "ask" : permission);
  }
  const workflow = assistant || planning || routing === "single" ? undefined : routing;
  const suggested = useMemo(() => automatic ? workflowFor(typed) : undefined, [automatic, typed]);
  const planJobs = useMemo(() => {
    if (!workflow || !harness.model) return;
    const { claudeModel, codexModel } = readPreferences();
    return assignments(workflow, typed, harness.models, harness.model, harness.effort, { claude: claudeModel, codex: codexModel });
  }, [workflow, typed, harness.models, harness.model, harness.effort]);
  const jobError = !workflow ? "" : !planJobs ? "Connect both Codex and Claude to delegate this request."
    : workflow !== "parallel" && (mode === "read-only" || (workflow === "codex" && fileAccess === "Read only"))
      ? "Implementation requires write access. Select Test both for read-only checks." : "";
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(false);
  const [codingDraftOpen, setCodingDraftOpen] = useState(false);
  const download = useResearchDownload(agent.downloadConversation, agent.setError);
  const copyContext = useCopyChatContext(workspace, agent.history, agent.setError);
  const nativeReview = useMemo(() => agentReview(agent.diff, agent.items), [agent.diff, agent.items]);
  const input = useAutoSizeTextarea(draft);
  const images = useRef<HTMLInputElement>(null);
  const assistantHome = assistant && !agent.opening && !agent.items.length && !agent.sessionId;
  const codingChat = !assistant && (codingDraftOpen || agent.opening || !!agent.items.length || !!agent.sessionId);
  const compactSessions = visible && codingChat && collapseSessionsByDefault;
  useLayoutEffect(() => { setSessionsCollapsed(compactSessions); }, [compactSessions]);
  const toggleSessions = useCallback(() => setSessionsCollapsed(value => !value), []);
  const submitting = router.routing || agent.preparing;
  const pendingTitle = submitting && !agent.currentId
    ? (router.routing ? draft : agent.items[agent.items.length - 1]?.text) || "New session" : undefined;
  const modelQuestion = design ? designDirections?.modelQuestions?.find(question => question.threadId === agent.sessionId) : undefined;
  const transcriptItems = useMemo(() => modelActivityItems(agent.items, modelQuestion), [agent.items, modelQuestion]);
  const { scroll, rows, followLatest } = useChatScroll(visible, transcriptItems);
  // This chat's own messages are already in it.
  const earlierChats = useMemo((): ChatList | undefined => assistant ? shared : {
    chats: agent.history.filter(chat => chat.provider !== agent.currentProvider || chat.id !== agent.currentId),
    cursor: agent.historyCursor, loading: agent.historyLoading, more: () => void agent.loadHistory(true),
  }, [assistant, shared, agent.history, agent.currentProvider, agent.currentId, agent.historyCursor, agent.historyLoading, agent.loadHistory]);
  const mentions = useContextMentions(workspace, input, draft, sources, (text, picked) => {
    draftRevision.current++;
    setDraft(text);
    if (!picked && !attachments.some(file => file.reference)) return;
    setAttachments(files => {
      const kept = files.filter(file => !file.reference || (file.name !== picked?.name && hasMention(text, file.name)));
      return picked ? [...kept, picked] : kept;
    });
  }, { earlier: earlierChats, testing: !assistant });
  useImperativeHandle(contextRef, () => file => {
    draftRevision.current++;
    setAttachments(items => addReference(items, file));
    requestAnimationFrame(() => input.current?.focus());
  }, [input]);
  const imageAttachments = useChatImageAttachments(agent.composer.key, files => {
    draftRevision.current++;
    setAttachments(items => [...items, ...files]);
  }, agent.setError);
  const voice = useVoiceDictation(agent.composer.key, visible && voiceEnabled, text => {
    draftRevision.current++;
    setDraft(value => appendDictation(value, text));
  });
  useEffect(() => { setPlanning(plan); setHistoryOpen(false); }, [provider, assistant, profile]);
  useLayoutEffect(() => { mentions.close(); }, [agent.composer.key]);
  useEffect(() => {
    if (!assistant && !agent.sessionId && !agent.busy) setPlanning(plan);
  }, [plan]);
  useEffect(() => { setCodingDraftOpen(false); }, [workspace, assistant]);
  useEffect(() => {
    if (historyRequest && !assistant) { setSessionsCollapsed(false); setHistoryOpen(true); void agent.loadHistory(); }
  }, [historyRequest]);
  useCodingSessionStarter(sessionStarter, agent, hasUnsavedFiles);
  const openedRequest = useRef<CodingSession>(undefined);
  useEffect(() => {
    // A hidden chat has no models yet, and a saved conversation needs one to open.
    if (!sessionRequest || openedRequest.current === sessionRequest || !visible || !harness.connections) return;
    openedRequest.current = sessionRequest;
    void openConversation(sessionRequest.id, sessionRequest.provider);
  }, [sessionRequest, visible, harness.connections]);
  const preferredProvider = usePreference("provider");
  useEffect(() => {
    // Apply changed defaults to a blank composer without switching ongoing conversations.
    if (assistant || !harness.model || agent.sessionId || agent.items.length || agent.busy || agent.working || draft || attachments.length) return;
    const next = harness.resetDefaults();
    if (next && next !== provider) agent.newChat(next);
  }, [preferredProvider, codexModel, claudeModel]);
  function loadEarlier() {
    if (!visible || !agent.currentId || !agent.turnsCursor || agent.loadingEarlier || agent.working) return;
    void agent.moreMessages();
  }
  useEffect(() => { if (visible && codingChat && agent.sessionId) void agent.loadHistory(false, true); }, [visible, codingChat, agent.sessionId, agent.loadHistory]);
  const settings = { model: harness.model?.id ?? "", effort: harness.effort, mode };
  const followUpName = providerName(agent.followUpProvider);
  // A live follow-up can only steer the running turn. Keep a draft addressed
  // to someone else in the composer until it can be routed as a new turn.
  const recipient = agent.busy && !assistant && !routing ? providerAddress(typed)?.provider : undefined;
  const waitNotice = recipient && recipient !== agent.followUpProvider
    ? `Wait for ${followUpName} to finish before sending to ${providerName(recipient)}.` : "";
  const hasInput = !!draft.trim() || attachments.length > 0;
  const sendDisabled = !hasInput || !!waitNotice || imageAttachments.pending || voice.phase !== "idle" || router.routing || access.changing ||
    (agent.busy ? !agent.canFollowUp : agent.working || !harness.model);
  const attachmentsDisabled = router.routing || access.changing || (agent.working && !agent.busy);
  async function send() {
    if (sendDisabled) return;
    if (!agent.busy && jobError) { agent.setError(jobError); return; }
    if (!agent.busy && !assistant && hasUnsavedFiles()) { agent.setError("Save your open files before starting the agent so it works with the current project contents."); return; }
    followLatest();
    let files: Attachment[];
    try { files = resolveContext(attachments, sources); }
    catch (error) { agent.setError(error instanceof Error ? error.message : String(error)); return; }
    const text = draft, revision = ++draftRevision.current;
    mentions.close();
    if (agent.busy) {
      const sent = await agent.sendFollowUp(text, files);
      if (sent && draftRevision.current === revision) {
        setDraft(""); setAttachments([]);
      }
      return;
    }
    if (!harness.model) return;
    let route: ModelRoute | undefined = planJobs ? { pair: planJobs } : undefined;
    if (choices) {
      agent.setError("");
      try {
        const result = await router.resolve(typed, choices);
        if (!result || revision !== draftRevision.current) return;
        route = result.route;
      } catch (error) {
        agent.setError(error instanceof Error ? error.message : String(error));
        return;
      }
      if (hasUnsavedFiles()) { agent.setError("Save your open files before starting the agent."); return; }
    }
    const preferences = readPreferences();
    const base = assistant ? settings : { ...settings, codingInstructions: codingInstructions(preferences) };
    let turn;
    try { turn = route && routedTurn(route, provider, base, preferences.fileAccess); }
    catch (error) { agent.setError(error instanceof Error ? error.message : String(error)); return; }
    const { lead, pair, request = base, owner = provider } = turn ?? {};
    // Resolve the actual writer first. An assignment never transfers trust to a different provider.
    const effective = {
      ...request, fastMode: usesFastMode(lead?.model ?? harness.model, fastProviders),
      mode: assistant ? request.mode : withFullAccess(owner, request.mode, access.grants[owner], preferences),
    };
    setDraft(""); setAttachments([]); setRouting(undefined); setHistoryOpen(false);
    setTurnEffort(lead?.effort);
    if (lead) harness.selectModel(modelKey(lead.model));
    const sent = pair ? await agent.delegate(pair, text, files, effective) : await agent.send(text, files, effective, owner);
    if (!sent && draftRevision.current === revision) {
      setRouting(routing);
      setDraft(value => value || text);
      setAttachments(value => value.length ? value : attachments);
    }
  }
  function newChat(keepSessions = false) {
    setFastProviders({});
    router.stop(); setTurnEffort(undefined);
    voice.cancel(); imageAttachments.cancel(); draftRevision.current++;
    const next = assistant ? provider : harness.resetDefaults() ?? provider;
    agent.newChat(next);
    if (!assistant) setPlanning(plan);
    if (compactSessions) setSessionsCollapsed(true);
    if (!agent.currentId) { setDraft(""); setAttachments([]); setRouting(undefined); }
    setCodingDraftOpen(keepSessions); setHistoryOpen(false); followLatest();
  }
  async function openConversation(id: string, owner: Provider) {
    if (id !== agent.currentId) setFastProviders({});
    router.stop(); setTurnEffort(undefined);
    voice.cancel(); imageAttachments.cancel(); draftRevision.current++; followLatest();
    const next = owner === provider ? { model: harness.model, effort: harness.effort } : harness.selectProvider(owner);
    const nextMode = assistant ? profile : codingMode(owner, { plan: planning, fileAccess }, "ask");
    const ok = await agent.resume(id, { model: next.model?.id ?? "", effort: next.effort, mode: nextMode }, owner);
    if (ok) setHistoryOpen(false);
  }
  function openFile(reference: string) {
    const session = codingSessionFrom(reference);
    if (session && onOpenCodingSession) { onOpenCodingSession(session); return; }
    const file = agentFileTarget(workspace, reference);
    if (file) onOpenFile(file);
    else agent.setError("This file reference is not inside the current project.");
  }
  const directionBoard = design && designDirections && agent.contextSessionId ? linkedPlan(designDirections.boards, agent.contextSessionId) : undefined;
  const waitingDirections = new Set(directionBoard?.designPlan?.decisions.filter(decision => designDirections?.waiting.includes(`${directionBoard.id}:${decision.id}`)).map(decision => decision.id));
  const codingSessions = useMemo(() => research && !agent.busy ? unlinkedCodingSessions(agent.items) : new Map<string, CodingSession>(), [research, agent.busy, agent.items]);
  const directionEntries = directionTranscript(directionBoard?.designPlan?.decisions ?? [], agent.items, agent.busy, waitingDirections);

  const conversations = <div className={`workspace-chat-history${assistantHome ? " agent-recent research-chat-recents" : ""}`}><strong>{assistant ? `${assistantName} conversations` : `Conversations in ${projectName}`}</strong>
      {assistant ? <AgentRecentActivities history historyLabel={`${assistantName} conversation history`} conversations={agent.history} busy={agent.busy || agent.working} currentId={agent.sessionId} currentProvider={provider} onDelete={agent.deleteConversation} onOpen={openConversation} /> : agent.history.map(chat => <button key={`${chat.provider}:${chat.id}`} type="button" disabled={agent.working} aria-current={agent.currentProvider === chat.provider && agent.currentId === chat.id} onClick={() => void openConversation(chat.id, chat.provider)}><span>{chat.title}</span><small>{new Date(chat.updated).toLocaleDateString()}</small></button>)}
      {!agent.history.length && !agent.historyCursor && <p>{agent.historyLoading ? "Loading conversations…" : "No conversations yet."}</p>}
      <HistoryEdge cursor={agent.historyCursor} loading={agent.historyLoading} onLoad={() => void agent.loadHistory(true)} />
    </div>;
  return <section className="workspace-chat" aria-label={assistant ? `${assistantName} chat` : "Project chat"}>
    <header className="workspace-chat-header">
      {assistant && <h2 className="research-chat-heading">{design ? <Palette aria-hidden="true" /> : <ResearchIcon name="ai" />}{assistantName} AI</h2>}
      {(codingChat || agent.items.length > 0 || agent.sessionId || historyOpen) && <button className={assistant ? undefined : "workspace-chat-back"} type="button" aria-label="Back to conversations" title="Back to conversations" disabled={agent.working} onClick={() => { if (historyOpen) setHistoryOpen(false); else newChat(); }}><ArrowLeft /></button>}
      {assistant && agent.sessionId && <button type="button" aria-label="Download conversation" title="Download conversation as text" disabled={agent.working || download.downloading} onClick={() => void download.start()}><Download /></button>}
      <button type="button" aria-label={fullscreenLabel} title={`${fullscreenLabel} (${fullscreenKeys})`}
        data-chat-fullscreen={visible || undefined} aria-keyshortcuts={chatFullscreenShortcut.replace("Mod", mac ? "Meta" : "Control")}
        aria-pressed={fullscreen} disabled={fullscreenDisabled} onClick={onToggleFullscreen}>
        {!fullscreen ? <Maximize2 /> : assistant ? <Minimize2 /> : <PanelRight />}
      </button>
      <button type="button" aria-label="New chat" title="New chat" disabled={agent.working} onClick={() => newChat(codingChat)}><SquarePen /></button>
      <button type="button" aria-label={assistant ? `Minimize ${assistantName.toLowerCase()} chat` : "Close chat sidebar"} title={assistant ? "Minimize chat" : "Close sidebar"} onClick={onClose}>{assistant ? <Minus /> : <PanelRightClose />}</button>
    </header>
    <WorkspaceNotice message={assistant && download.downloaded ? "Downloaded successfully" : copyContext.notice} within={scroll.current} />
    {historyOpen && !assistantHome && !codingChat && conversations}
    <div className={`workspace-chat-body${codingChat ? " has-sessions" : ""}`}>
    {codingChat && <AgentSessions collapsed={sessionsCollapsed} onToggle={toggleSessions} onNewChat={() => newChat(true)} conversations={agent.history} submitting={submitting} pendingTitle={pendingTitle} currentId={agent.currentId} provider={agent.currentProvider} activeProvider={provider} runningIds={agent.runningIds} working={agent.working} busy={agent.busy} loading={agent.historyLoading} cursor={agent.historyCursor} onLoadMore={() => void agent.loadHistory(true)} onDelete={agent.deleteConversation} onOpen={openConversation} onCopyContext={copyContext.copy} />}
    <div className={`workspace-chat-content${assistantHome ? " research-chat-home" : ""}${agent.items.length || codingChat || agent.opening ? " has-messages" : agent.history.length ? " has-recents" : ""}`}>
      <div className="agent-transcript" ref={scroll}>
        <div className="agent-transcript-rows" ref={rows}>
          {agent.opening && !agent.items.length && <div className="agent-working" role="status"><LoaderCircle className="agent-spinner" aria-hidden="true" />Opening conversation…</div>}
          {!agent.opening && !agent.items.length && !codingChat && <div className="workspace-chat-welcome"><h2>{design ? "What would you like to design?" : research ? "What would you like to explore?" : "What are we building?"}</h2><p>{design ? "Ask a question, or explore a direction for your design." : research ? "Ask a question, or ask me to add your findings to a document or canvas." : "Ask anything about your project."}</p></div>}
          <HistoryEdge earlier cursor={visible && !agent.working ? agent.turnsCursor : null} loading={agent.loadingEarlier} onLoad={loadEarlier} />
          <AgentMarkdownImages workspace={workspace}>
          <AgentMessages loadImageView={agent.loadImageView} continuous={design} pendingQuestionAnchors={new Set([...directionEntries.placements].filter(([, decisions]) => decisions.some(decision => !decision.approval && decision.id === directionBoard?.designPlan?.decisions.slice(-1)[0]?.id)).map(([id]) => id))} afterItem={directionBoard && designDirections ? item => {
            const decisions = directionEntries.placements.get(item.id) ?? [];
            return decisions.length ? <DesignDirectionPicker state={designDirections} board={directionBoard} decisions={decisions} busy={agent.busy || agent.working || !harness.model} onSend={message => agent.send(message, [], settings)} onOpenSource={url => onOpenResearchSource?.({ url, title: "Design reference", origin: "saved" })} /> : null;
          } : codingSessions.size ? item => {
            const session = codingSessions.get(item.id);
            return session && <button type="button" className="agent-text-button" onClick={() => onOpenCodingSession?.(session)}>Open the coding session</button>;
          } : undefined} hiddenMessageIds={directionEntries.hiddenMessageIds} breakAfter={new Set([...directionEntries.placements.keys(), ...codingSessions.keys()])} directionBoardFor={directionBoard && designDirections ? item => item.kind === "assistant" ? { id: directionBoard.id, linkMentions: directionEntries.boardLinkIds.has(item.id), open: () => designDirections.openBoard(directionBoard.id) } : undefined : undefined} loadTokenUsage={agent.loadTokenUsage} loadSourceTokenUsage={agent.loadSourceTokenUsage} items={transcriptItems} research={assistant} onOpenSource={onOpenResearchSource} busy={agent.busy} onOpenFile={openFile} onReviewChanges={nativeReview.diff || nativeReview.changes.length ? () => onReviewChanges(nativeReview, provider === "codex" ? "Codex" : "Claude") : undefined} branchDisabled={toolsDisabled || !agent.sessionId} onError={agent.setError} onBranch={item => { voice.cancel(); void agent.branch(item, settings).then(ok => { if (ok) { setFastProviders({}); draftRevision.current++; followLatest(); setHistoryOpen(false); } }); }} />
          </AgentMarkdownImages>
          {agent.testing.length > 0 && <div className="agent-working" role="status"><LoaderCircle className="agent-spinner" aria-hidden="true" />{agent.testing.map(p => p === "codex" ? "Codex" : "Claude").join(" & ")} · Testing independently · Read only</div>}
          {agent.busy && !agent.testing.length && <AgentWorking progress={agent.progress} items={agent.items} preparing={agent.preparing} waiting={agent.requests.length > 0 || !!modelQuestion || waitingDirections.size > 0} provider={provider === "codex" ? "Codex" : "Claude"} />}
          {agent.requests.map(request => <AgentApproval key={String(request.id)} request={request} onRespond={agent.respond}
            onOpenUrl={url => onOpenResearchSource({ url, title: url, origin: "web" })} onAllowAll={assistant ? agent.allowAllCommands : undefined}
            onFullAccess={liveAccess && !blocked && !access.grants[provider] ? () => changePermission("full") : undefined}
            preferred={preferredApproval} action={agent.reusable(request)} onDecide={agent.decide} />)}
        </div>
      </div>
      {agent.error && <div className="agent-error" role="alert"><span>{agent.error}</span><button type="button" aria-label="Dismiss agent error" onClick={() => agent.setError("")}><X /></button></div>}
      {sharing && !agent.busy && <p className="agent-status" role="status">Your next message will share {assistant ? "recent chat text" : "this chat’s messages, changed files and command results"} with {providerName(draftProvider)}.</p>}
      <div className="workspace-chat-composer" data-context-drop={contextDrop || undefined}>
        {modelQuestion && !modelQuestion.status && <DesignModelPicker key={modelQuestion.id} question={modelQuestion} workspace={workspace} />}
        {voice.error && <div key={voice.error} className={`agent-error${voice.persistent ? "" : " voice-notice"}`} role="alert" onAnimationEnd={event => { if (!voice.persistent && event.target === event.currentTarget) voice.dismiss(); }}><span>{voice.error}</span>{voice.recoverable && <button className="agent-text-button voice-authorize" type="button" disabled={voice.phase !== "idle"} onClick={() => void voice.authorize()}>Authorize access</button>}<button type="button" aria-label="Dismiss voice error" onClick={voice.dismiss}><X /></button></div>}
        {!assistant && <span className="workspace-chat-project" title={workspace}><FolderOpen size={15} /><span>{projectName}</span></span>}
        {waitNotice && <div className="agent-assignment" role="status">{waitNotice}</div>}
        {automatic && <div className="agent-assignment" role="status">
          {router.routing ? <><LoaderCircle className="agent-spinner" aria-hidden="true" />Checking models and roles…</> : <>
            {suggested === "parallel" ? "Suggested · Test both. " : suggested ? (suggested === "codex" ? "Suggested · Codex → Claude. " : "Suggested · Claude → Codex. ") : ""}
            {addressed && !addressed.model ? `Connect ${providerName(addressed.provider)} or choose another model.`
              : addressed?.bare ? `Send to ${providerName(draftProvider)}`
              : `${providerName(draftProvider)} will check model requests on send.`}
            <button type="button" aria-label="Use the current chat model" title="Use the current chat model" onClick={() => setRouting("single")}><X /></button>
          </>}
        </div>}
        {workflow && <div className="agent-assignment" role="status">
          {jobError || (planJobs && <>{assignmentLabel(planJobs.first)} {workflow === "parallel" ? " + " : " → "}{assignmentLabel(planJobs.second)}</>)}
          <button type="button" aria-label="Use only the selected model" title="Use only the selected model" onClick={() => setRouting("single")}><X /></button>
        </div>}
        {mentions.range && <ContextMentions menu={mentions} />}
        {attachments.some(file => !file.reference) && <div className="agent-attachments">{attachments.filter(file => !file.reference).map(file => <span key={file.id} title={file.path}>{file.url && <img src={file.url} alt="" />}<span>{file.path && "@"}{file.name}</span><button type="button" disabled={router.routing} aria-label={`Remove ${file.name}`} onClick={() => { draftRevision.current++; setAttachments(value => value.filter(item => item.id !== file.id)); }}><X /></button></span>)}</div>}
        <div className="chat-draft">
          {attachments.some(file => file.reference) && <MentionHighlights input={input} draft={draft} attachments={attachments} />}
          <textarea readOnly={router.routing} wrap="soft" ref={input} aria-label="Message" placeholder={agent.busy ? `Send a follow-up to ${followUpName}…` : design ? "Ask a question or describe your design…" : research ? "Ask a question or request a board update…" : "Ask a question or describe a change…"} value={draft} onPaste={event => { if (!mentions.paste(event)) imageAttachments.onPaste(event); }} aria-controls={mentions.range ? mentions.listId : undefined}
          aria-activedescendant={mentions.options.length ? mentions.listId + "-" + mentions.active : undefined}
          onBlur={mentions.close} onClick={mentions.close}
          onChange={event => mentions.change(event.target.value, event.target.selectionStart)}
          onKeyDown={event => { if (mentions.keyDown(event)) return; if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
        </div>
        <div className="workspace-chat-toolbar">
          <div className="workspace-chat-settings">
            {!assistant && <WorkspaceSelect label="Chat mode" value={workflow ?? (mode === "plan" ? "plan" : "agent")}
              disabled={toolsDisabled} menuClassName="chat-mode-menu"
              options={[{ value: "agent", label: "Agent" }, { value: "plan", label: "Plan", disabled: mode === "read-only",
                description: mode === "read-only" ? "Requires workspace access" : undefined },
                { value: "codex", group: "delegate", label: "Codex → Claude", description: "Codex implements, Claude tests", disabled: mode === "read-only" || fileAccess === "Read only" },
                { value: "claude", group: "delegate", label: "Claude → Codex", description: "Claude implements, Codex tests", disabled: mode === "read-only" },
                { value: "parallel", group: "delegate", label: "Test both", description: "Two independent read-only reports" }]}
              onChange={value => {
                setPlanning(value === "plan");
                setRouting(value === "agent" ? "single" : value === "plan" ? undefined : value as Workflow);
              }} />}
            <ChatModelSelect harness={draftHarness} disabled={toolsDisabled} fastMode={usesFastMode(draftHarness.model, fastProviders)}
              onFastModeChange={enabled => setFastProviders(current => ({ ...current, [draftProvider]: enabled }))}
              onSelect={model => {
                draftRevision.current++;
                if (addressed) setRouting("single");
                if (model.provider !== provider) agent.switchProvider(model.provider);
                harness.selectModel(modelKey(model));
              }} />
            {draftHarness.effortOptions.length > 0 && <WorkspaceSelect label="Reasoning effort" value={agent.busy && turnEffort ? turnEffort : draftHarness.effort}
              disabled={toolsDisabled} options={draftHarness.effortOptions} onChange={effort => {
                if (!updatePreferences({ effort })) agent.setError("Build could not save the reasoning effort.");
              }} />}
          </div>
          <div className="workspace-chat-actions">
            {!assistant && <ChatPermissions preferred={preferredApproval} onPrefer={preferApproval} onDecide={agent.decide}
              pending={pendingAction && pendingRequest ? { ...pendingAction, request: pendingRequest } : undefined} provider={draftProvider} permission={draftProvider === provider ? agent.permission : "ask"} locked={locked}
              full={access.grants[draftProvider]} blocked={blocked} planning={planning} testing={agent.testing.length > 0}
              disabled={toolsDisabled} liveAccess={liveAccess} onChange={changePermission} />}
            <button type="button" disabled={attachmentsDisabled} aria-label="Add context" aria-haspopup="listbox" aria-expanded={!!mentions.range}
              title={activeFile && onAttachContext ? "Add context · Shift-click to attach selection or current file" : "Add context"}
              onMouseDown={event => event.preventDefault()}
              onClick={event => event.shiftKey && activeFile && onAttachContext ? onAttachContext() : mentions.open()}><AtSign /></button>
            <button type="button" disabled={attachmentsDisabled} aria-label="Attach image" title="Attach image" onClick={() => images.current?.click()}><Paperclip /></button>
            <input className="chat-sr-only" type="file" ref={images} accept="image/png,image/jpeg,image/gif,image/webp" disabled={attachmentsDisabled} aria-label="Image attachment" onChange={event => { const file = event.target.files?.[0]; if (file) void imageAttachments.add([file]); event.target.value = ""; }} />
            <VoiceDictation voice={voice} disabled={attachmentsDisabled || !voiceEnabled} />
            {(agent.busy || router.routing) && <button className="workspace-chat-send workspace-chat-stop" type="button" aria-label="Stop response" title="Stop response" onClick={() => { draftRevision.current++; if (router.routing) router.stop(); else void agent.stop(); }}><span aria-hidden="true" /></button>}
            {!router.routing && <button className="workspace-chat-send" type="button" disabled={sendDisabled}
              aria-label={agent.busy && !waitNotice ? `Send follow-up to ${followUpName}` : "Send message"}
              title={waitNotice || (agent.busy ? `Send follow-up to ${followUpName} (Enter)` : "Send (Enter); new line (Shift+Enter)")} onClick={() => void send()}><ArrowUp /></button>}
          </div>
        </div>
      </div>
      {assistantHome && conversations}
      {!assistant && !codingChat && !historyOpen && <AgentRecentActivities key={workspace} conversations={agent.history} busy={agent.busy || agent.working} onOpen={openConversation} onDelete={agent.deleteConversation} onCopyContext={copyContext.copy} />}
    </div>
    </div>
  </section>;
}
