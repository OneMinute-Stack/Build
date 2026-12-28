import ResearchAssistant from "../research/ResearchAssistant";
import type { ResearchChatOptions } from "../research/ResearchChatWindow";
import "./DesignAssistant.css";

export default function DesignAssistant(props: {
  chat: ResearchChatOptions; visible: boolean; buttonContainer: HTMLElement | null;
}) {
  return <ResearchAssistant {...props} kind="design" />;
}
