import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { clipboardImages } from "../services/attachmentImages";
import { imageAttachment, type Attachment } from "../services/chat/native";

export function useChatImageAttachments(scope: string, onAttach: (images: Attachment[]) => void, onError: (message: string) => void) {
  const generation = useRef(0);
  const [pending, setPending] = useState(0);

  function cancel() { generation.current++; setPending(0); }
  useEffect(() => {
    cancel();
    return () => { generation.current++; };
  }, [scope]);

  async function add(files: File[]) {
    if (!files.length) return;
    const revision = generation.current;
    setPending(value => value + 1);
    const images: Attachment[] = [];
    const errors: string[] = [];
    // Decode one large clipboard image at a time, in paste order.
    for (const file of files) {
      try { images.push(await imageAttachment(file)); }
      catch (cause) { errors.push(String(cause)); }
      if (revision !== generation.current) return;
    }
    if (images.length) onAttach(images);
    if (errors.length) onError([...new Set(errors)].join(" "));
    setPending(value => value - 1);
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = clipboardImages(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void add(files);
  }

  return { add, onPaste, cancel, pending: pending > 0 };
}
