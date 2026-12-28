import { useRef, useState } from "react";
import { createPreviewTool, type PreviewController } from "../services/browserPreview";

export function useBrowserPreview(show: (foreground: boolean) => boolean, finish: (watching: boolean) => void) {
  const controller = useRef<PreviewController>(null);
  const callbacks = useRef({ show, finish });
  callbacks.current = { show, finish };
  const [actions] = useState(() => createPreviewTool(
    () => controller.current,
    foreground => callbacks.current.show(foreground),
    watching => callbacks.current.finish(watching),
  ));
  return { controller, ...actions };
}
