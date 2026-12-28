import { useEffect, useRef } from "react";

export function useModalDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // Keep showModal's native focus step from activating a field or action.
    // Restore interaction synchronously, before the first paint or Tab press.
    element.inert = true;
    try { element.showModal(); }
    finally { element.inert = false; }
    return () => element.close();
  }, []);
  return dialog;
}
