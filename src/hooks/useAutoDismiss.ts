import { useEffect } from "react";

export function useAutoDismiss(message: string, setMessage: (message: string) => void, delay = 5000) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), delay);
    return () => window.clearTimeout(timer);
  }, [message, setMessage, delay]);
}
