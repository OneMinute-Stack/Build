import { createPortal } from "react-dom";
import { CheckCircle2 } from "lucide-react";

// A short success message in the bottom right corner of the window.
export default function WorkspaceNotice({ message, within }: { message: string; within: Element | null }) {
  if (!message || !within) return null;
  return createPortal(<div className="workspace-notice" role="status"><CheckCircle2 aria-hidden="true" /><span>{message}</span></div>,
    within.closest(".workspace") ?? document.body);
}
