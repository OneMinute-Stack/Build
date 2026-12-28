import HistoryEdge from "./HistoryEdge";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { otherProvider } from "../../services/chat/codingThreads";
import { sessionAge } from "../../services/chat/sessionAge";
import { PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import type { Conversation, Provider } from "../../services/chat/native";
import AgentRecentActivities from "./AgentRecentActivities";
import "./AgentSessions.css";

function SessionModels({ first, mixed }: { first: Provider; mixed?: boolean }) {
  const providers = mixed ? [first, otherProvider(first)] : [first];
  return <>
    <span className="agent-session-logos" aria-hidden="true">
      {providers.map(owner => <span key={owner} className={owner === "claude" ? "chat-model-logo chat-model-logo-claude" : "chat-model-logo"} />)}
    </span>
    <span className="agent-session-models">{providers.map(owner => owner === "claude" ? "Claude" : "Codex").join(" & ")}</span>
  </>;
}

export default function AgentSessions({ collapsed, onToggle, onNewChat, conversations, submitting, pendingTitle, currentId, provider, activeProvider, runningIds, working, busy, loading, cursor, onLoadMore, onOpen, onDelete, onCopyContext }: {
  collapsed: boolean;
  onToggle: () => void;
  onNewChat: () => void;
  conversations: Conversation[];
  submitting: boolean;
  pendingTitle?: string;
  currentId: string | null;
  provider: Provider;
  activeProvider: Provider;
  runningIds: ReadonlySet<string>;
  working: boolean;
  busy: boolean;
  loading: boolean;
  cursor: string | null;
  onLoadMore: () => void;
  onOpen: (id: string, provider: Provider) => void;
  onDelete: (id: string, provider: Provider) => Promise<boolean>;
  onCopyContext: (chat: Conversation) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (submitting && list.current) list.current.scrollTop = 0;
  }, [submitting]);
  // Model routing can precede the optimistic message. A new conversation has
  // no provider ID yet, so its temporary row must never open or delete a chat.
  const current = submitting && conversations.find(chat => chat.id === currentId && chat.provider === provider);
  const pending = pendingTitle ? { id: "pending", title: pendingTitle, provider, updated: Date.now() } : undefined;
  const rows = pending ? [pending, ...conversations]
    : current && current !== conversations[0] ? [{ ...current, updated: Date.now() }, ...conversations.filter(chat => chat !== current)]
    : conversations;
  const [, refreshAges] = useState(0);
  useEffect(() => {
    if (collapsed || !conversations.length) return;
    const timer = window.setInterval(() => refreshAges(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [collapsed, conversations.length]);
  return <aside className={`agent-sessions${collapsed ? " is-collapsed" : ""}`} aria-label="Sessions">
    <header className="agent-sessions-header">
      {!collapsed && <h2>Sessions</h2>}
      <div className="agent-sessions-actions">
        {!collapsed && <button type="button" aria-label="New chat" title="New chat" disabled={working} onClick={onNewChat}><Plus /></button>}
        <button type="button" aria-label={collapsed ? "Expand sessions" : "Collapse sessions"} title={collapsed ? "Expand sessions" : "Collapse sessions"} aria-expanded={!collapsed} onClick={onToggle}>{collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</button>
      </div>
    </header>
    {!collapsed && <div ref={list} className="agent-sessions-list" aria-busy={loading}>
      <AgentRecentActivities history onCopyContext={onCopyContext} historyLabel="Chat sessions" conversations={rows} currentId={pending?.id ?? currentId} currentProvider={provider} busy={working || !!pendingTitle} deleteBusy={working || busy || !!pendingTitle} onOpen={onOpen} onDelete={onDelete} renderDetails={chat => <>
        <time className="agent-session-age">{sessionAge(chat.updated)}</time>
        <span className="agent-session-details">
          <SessionModels mixed={chat.mixed} first={chat.mixed && chat.provider === provider && chat.id === currentId ? activeProvider : chat.provider} />
          {runningIds.has(`${chat.provider}:${chat.id}`) && <span className="agent-session-running" role="img" aria-label="Agent working" title="Agent working" />}
        </span>
      </>} />
      {!rows.length && !cursor && <p role="status">{loading ? "Loading sessions…" : "No sessions yet."}</p>}
      <HistoryEdge cursor={cursor} loading={loading} onLoad={onLoadMore} />
    </div>}
  </aside>;
}
