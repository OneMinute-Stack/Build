import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Copy, History, MessageSquareText, MoreHorizontal, Trash2 } from "lucide-react";
import type { Conversation, Provider } from "../../services/chat/native";
import DesignContextMenu from "../designs/DesignContextMenu";
import AgentDeleteDialog from "./AgentDeleteDialog";

export default function AgentRecentActivities({ conversations, busy, deleteBusy = busy, onOpen, onDelete, history = false, currentId, currentProvider, historyLabel = "Research conversation history", renderDetails, onCopyContext }: {
  conversations: Conversation[];
  busy: boolean;
  deleteBusy?: boolean;
  onOpen: (id: string, provider: Provider) => void;
  onDelete: (id: string, provider: Provider) => Promise<boolean>;
  history?: boolean;
  historyLabel?: string;
  currentId?: string | null;
  currentProvider?: Provider;
  renderDetails?: (chat: Conversation) => ReactNode;
  // Coding chats can be added to another chat. They get a menu with both actions.
  onCopyContext?: (chat: Conversation) => void;
}) {
  const [confirming, setConfirming] = useState<Conversation | null>(null);
  const [deletingChat, setDeletingChat] = useState<Conversation | null>(null);
  const [menu, setMenu] = useState<{ chat: Conversation; x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const isCurrent = (chat: Conversation) => currentId === chat.id && currentProvider === chat.provider;
  const sameChat = (a: Conversation | null, b: Conversation) => a?.id === b.id && a?.provider === b.provider;
  function openMenu(chat: Conversation, button: HTMLButtonElement) {
    menuButton.current = button;
    const rect = button.getBoundingClientRect();
    setMenu({ chat, x: rect.left, y: rect.bottom + 4 });
  }
  if (!conversations.length) return null;
  return <section className={`agent-recent${history ? " agent-history-list" : ""}`} aria-label={history ? historyLabel : "Recent Activities"}>
    {!history && <h2><History /><span>Recent Activities</span></h2>}
    <ul>{(history ? conversations : conversations.slice(0, 5)).map(chat => <li key={`${chat.provider}:${chat.id}`}>
      <div className="agent-recent-row">
        <button type="button" className="agent-recent-open" title={chat.title} disabled={busy} aria-current={isCurrent(chat) || undefined} onClick={() => onOpen(chat.id, chat.provider)}>
          {!history && <MessageSquareText />}<span>{chat.title}</span>
          {renderDetails ? renderDetails(chat) : <time dateTime={new Date(chat.updated).toISOString()} title={new Date(chat.updated).toLocaleString()}>{history ? new Date(chat.updated).toLocaleDateString() : new Date(chat.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>}
        </button>
        {onCopyContext ? <button type="button" className="agent-recent-action" aria-label={`Actions for ${chat.title}`} title="Conversation actions" disabled={busy && isCurrent(chat)} aria-haspopup="menu" aria-expanded={sameChat(menu?.chat ?? null, chat)}
          onClick={event => sameChat(menu?.chat ?? null, chat) ? setMenu(null) : openMenu(chat, event.currentTarget)} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); openMenu(chat, event.currentTarget); } }}><MoreHorizontal /></button>
          : <button type="button" className="agent-recent-action" aria-label={`Delete ${chat.title}`} title={isCurrent(chat) ? "Open a new chat before deleting this conversation" : "Delete conversation"} disabled={deleteBusy || isCurrent(chat)} aria-expanded={sameChat(confirming, chat)} onClick={() => setConfirming(value => sameChat(value, chat) ? null : chat)}><Trash2 /></button>}
      </div>
      {sameChat(confirming, chat) && <div className="agent-recent-confirm">
        <span>{history ? "Delete this conversation and its saved history?" : "Delete this conversation and its agent sessions?"}</span>
        <button type="button" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
        <button type="button" className="agent-recent-confirm-delete" disabled={deleteBusy || isCurrent(chat)} aria-haspopup="dialog" onClick={() => setDeletingChat(chat)}>Delete</button>
      </div>}
    </li>)}</ul>
    {menu && onCopyContext && createPortal(<div className="workspace-select-menu chat-session-menu"><DesignContextMenu label="Conversation actions" x={menu.x} y={menu.y} anchor={menuButton} onClose={() => setMenu(null)} items={[
      { label: "Copy conversation context", icon: Copy, group: "context", action: () => onCopyContext(menu.chat) },
      { label: "Delete conversation", icon: Trash2, group: "delete", disabled: deleteBusy || isCurrent(menu.chat), action: () => setDeletingChat(menu.chat),
        description: isCurrent(menu.chat) ? "Open a new chat first" : deleteBusy ? "Wait for the agent to finish" : undefined },
    ]} /></div>, menuButton.current!.closest(".workspace") ?? document.body)}
    {deletingChat && <AgentDeleteDialog conversation={deletingChat} disabled={deleteBusy || isCurrent(deletingChat)} onDelete={async id => { const deleted = await onDelete(id, deletingChat.provider); if (deleted) setConfirming(null); return deleted; }} onClose={() => setDeletingChat(null)} />}
  </section>;
}
