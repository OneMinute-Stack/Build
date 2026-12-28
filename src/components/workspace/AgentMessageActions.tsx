import ResearchTokenUsageDialog from "../research/ResearchTokenUsageDialog";
import type { LoadResearchTokenUsage } from "../../services/researchAI/tokenUsage";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesColumn, Check, Copy, GitFork, MoreHorizontal } from "lucide-react";
import DesignContextMenu from "../designs/DesignContextMenu";
import { useCopyMessage } from "../../hooks/useCopyMessage";
import { messageTime } from "../../services/chat/messageTime";
import type { AgentItem } from "../../services/chat/native";

export default function AgentMessageActions({ item, research = false, loadTokenUsage, loadSourceTokenUsage, onBranch, branchDisabled, actionsHidden, onError }: {
  research?: boolean; loadTokenUsage?: LoadResearchTokenUsage; loadSourceTokenUsage?: LoadResearchTokenUsage; item: AgentItem; onBranch: (item: AgentItem) => void; branchDisabled: boolean; actionsHidden: boolean; onError: (message: string) => void;
}) {
  const [usageOpen, setUsageOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (actionsHidden) setMenu(null); }, [actionsHidden]);
  const { copied, copy } = useCopyMessage(item.text, onError);
  const canBranch = !!(item.turnId || item.messageId) && !["pending", "failed", "cancelled"].includes(item.delivery ?? "");
  const usageAction = { label: "View token usage", icon: ChartNoAxesColumn, group: "details", action: () => setUsageOpen(true) };
  function openMenu() {
    const rect = anchor.current!.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4 });
  }
  return <div ref={anchor} className={`agent-message-actions${menu ? " is-open" : ""}`}>
    {!actionsHidden && <>
      <button type="button" aria-label={copied ? "Message copied" : "Copy message"} title={copied ? "Copied" : "Copy message"} onClick={() => void copy()}>{copied ? <Check /> : <Copy />}</button>
      <button ref={moreButton} type="button" aria-label="Message actions" title="Message actions" aria-haspopup="menu" aria-expanded={!!menu} onClick={() => menu ? setMenu(null) : openMenu()} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); openMenu(); } }}><MoreHorizontal /></button>
    </>}
    {item.timestamp !== undefined && <time dateTime={new Date(item.timestamp).toISOString()}>{messageTime(item.timestamp)}</time>}
    {!actionsHidden && menu && createPortal(<div className="workspace-select-menu"><DesignContextMenu label="Message actions" {...menu} anchor={moreButton} onClose={() => setMenu(null)} items={research ? [usageAction] : [
      { label: "Branch in new chat", icon: GitFork, group: "conversation", disabled: branchDisabled || !canBranch, action: () => onBranch(item) },
      usageAction,
    ]} /></div>, anchor.current!.closest(".workspace") ?? document.body)}
    {usageOpen && createPortal(<ResearchTokenUsageDialog turnId={item.sourceUsageId ?? item.turnId ?? item.messageId}
      load={item.sourceUsageId ? loadSourceTokenUsage : loadTokenUsage} onClose={() => { setUsageOpen(false); moreButton.current?.focus(); }} />, anchor.current!.closest(".workspace") ?? document.body)}
  </div>;
}
