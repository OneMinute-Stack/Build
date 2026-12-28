import { useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import type { Conversation } from "../../services/chat/native";
import { shortName } from "../../services/chat/workspaceContext";

export default function AgentDeleteDialog({ conversation, disabled, onDelete, onClose }: {
  conversation: Conversation;
  disabled: boolean;
  onDelete: (id: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useModalDialog();
  const titleId = useId(), descriptionId = useId();
  const inFlight = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  function close() { dialog.current?.close(); onClose(); }
  async function confirm() {
    if (disabled || inFlight.current) return;
    inFlight.current = true; setDeleting(true); setError("");
    try {
      if (await onDelete(conversation.id)) close();
      else setError("Could not delete this conversation. Please try again.");
    } catch {
      setError("Could not delete this conversation. Please try again.");
    } finally { inFlight.current = false; setDeleting(false); }
  }
  return <dialog ref={dialog} className="unsaved-dialog agent-delete-dialog" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); if (!inFlight.current) close(); }}>
    <h2 id={titleId}><TriangleAlert aria-hidden="true" />Delete conversation?</h2>
    <p id={descriptionId}>“{shortName(conversation.title)}” and its {conversation.mixed ? "Claude and Codex history" : "history"} will be permanently deleted. This cannot be undone.</p>
    {error && <p role="alert">{error}</p>}
    <div className="unsaved-actions">
      <button type="button" disabled={deleting} onClick={close}>Cancel</button>
      <button type="button" className="agent-delete-confirm" disabled={disabled || deleting} onClick={() => void confirm()}>{deleting ? "Deleting…" : "Delete conversation"}</button>
    </div>
  </dialog>;
}
