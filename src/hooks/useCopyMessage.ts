import { useEffect, useRef, useState } from "react";

export function useCopyMessage(text: string, onError: (message: string) => void) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch { onError("Couldn’t copy this message. Please try again."); }
  }
  return { copied, copy };
}
