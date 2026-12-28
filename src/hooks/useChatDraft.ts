import { useLayoutEffect, useRef, useState } from "react";
import { chatDrafts } from "../services/chat/drafts";
import type { Workflow } from "../services/chat/delegation";
import type { Attachment } from "../services/chat/native";

export function useChatDraft(key: string, owner: object, isNew: boolean) {
  const [cache] = useState(chatDrafts);
  const draftRevision = useRef(0);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [routing, setRouting] = useState<Workflow | "single">();

  // Restore before paint, including after a failed navigation rolls back.
  useLayoutEffect(() => {
    const next = cache.select(key, owner, isNew, { text: draft, attachments, routing });
    if (!next) return;
    draftRevision.current++;
    setDraft(next.text);
    setAttachments(next.attachments);
    setRouting(next.routing);
  }, [key, owner, isNew]);

  return { key, draft, setDraft, attachments, setAttachments, routing, setRouting, draftRevision, forget: cache.forget };
}
