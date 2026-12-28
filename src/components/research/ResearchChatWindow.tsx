import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import WorkspaceChat, { type WorkspaceChatProps } from "../workspace/WorkspaceChat";
import type { useRightSidebarResize } from "../../hooks/useRightSidebarResize";
import { useResearchChatLayout } from "../../hooks/useResearchChatLayout";
import "./ResearchChatWindow.css";

export type ResearchChatOptions = Omit<WorkspaceChatProps, "visible" | "onClose" | "design" | "research" | "fullscreen" | "onToggleFullscreen">;

export default function ResearchChatWindow({ chat, open, onClose, resize, kind = "research" }: {
  kind?: "research" | "design"; chat: ResearchChatOptions; open: boolean; onClose: () => void; resize: ReturnType<typeof useRightSidebarResize>;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const layout = useResearchChatLayout(resize.container, fullscreen, open);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target !== document.body && !(target instanceof Element && target.closest(`#${kind}-chat-window, [aria-controls="${kind}-chat-window"]`))) return;
      if (fullscreen) setFullscreen(false);
      else onClose();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open, kind, fullscreen, onClose]);
  if (!layout.root) return null;
  return createPortal(<div className="research-chat-layer" style={layout.bounds ?? undefined} hidden={!open || !layout.bounds}>
  <div id={`${kind}-chat-window`} className={`research-chat-window${fullscreen ? " is-fullscreen" : ""}`} style={fullscreen ? undefined : { width: resize.width }} role="dialog" aria-label={kind === "design" ? "Design AI" : "Research AI"}>
    {!fullscreen && <div className="right-sidebar-resizer" role="separator" aria-label={`${kind === "design" ? "Design" : "Research"} chat width`} title="Drag to resize. Double-click to expand." aria-orientation="vertical" aria-valuemin={resize.min} aria-valuemax={resize.available} aria-valuenow={resize.width} tabIndex={0} onPointerDown={resize.onPointerDown} onPointerMove={resize.onPointerMove} onPointerUp={resize.onPointerUp} onPointerCancel={resize.onPointerUp} onLostPointerCapture={resize.onPointerUp} onKeyDown={resize.onKeyDown} onDoubleClick={resize.reset} />}
    <WorkspaceChat {...chat} visible={open} research={kind === "research"} design={kind === "design"} fullscreen={fullscreen} onToggleFullscreen={() => setFullscreen(value => !value)} onClose={onClose} />
  </div></div>, layout.root);
}
