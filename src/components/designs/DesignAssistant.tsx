import ResearchAssistant from "../research/ResearchAssistant";
import type { ResearchChatOptions } from "../research/ResearchChatWindow";
import "./DesignAssistant.css";

export default function DesignAssistant(props: {
  chat: ResearchChatOptions; visible: boolean; buttonContainer: HTMLElement | null; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  return <ResearchAssistant {...props} kind="design" />;
}
