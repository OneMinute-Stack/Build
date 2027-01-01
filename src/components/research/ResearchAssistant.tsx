import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Palette } from "lucide-react";
import ResearchIcon from "./ResearchIcon";
import { useRightSidebarResize } from "../../hooks/useRightSidebarResize";
import type { ResearchChatOptions } from "./ResearchChatWindow";
import "./ResearchWorkspace.css";

const ResearchChatWindow = lazy(() => import("./ResearchChatWindow"));

// The window stays mounted; its session hook keeps a separate pool for each board.
export default function ResearchAssistant({ chat, visible, buttonContainer, open, onOpenChange, kind = "research" }: {
  kind?: "research" | "design"; chat: ResearchChatOptions; visible: boolean; buttonContainer: HTMLElement | null;
  open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const resize = useRightSidebarResize({ initialWidth: 440, minWidth: 320, horizontalInset: 32 });
  return <div ref={resize.container} className="research-assistant" hidden={!visible}>
    {mounted && <Suspense fallback={null}><ResearchChatWindow kind={kind} chat={chat} resize={resize} open={open && visible} onClose={() => onOpenChange(false)} /></Suspense>}
    {visible && buttonContainer && createPortal(<button type="button" className={`research-ai-button${kind === "design" ? " design-ai-button" : ""}`} aria-expanded={open} aria-controls={`${kind}-chat-window`} onClick={() => onOpenChange(!open)}>
      {kind === "design" ? <Palette className="research-ai-icon" aria-hidden="true" /> : <ResearchIcon name="ai" className="research-ai-icon" />}
      <span>Ask {kind === "design" ? "Design" : "Research"} AI</span>
      <ChevronDown className="research-ai-chevron" size={16} aria-hidden="true" />
    </button>, buttonContainer)}
  </div>;
}
