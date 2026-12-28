import { useEffect, useState, type RefObject } from "react";
import { readWorkspaceImage } from "../services/workspace";
import { markdownFileTarget } from "../services/markdownPreview";

export function useMarkdownImage(workspace: string, documentPath: string, source: string) {
  const remote = /^https?:\/\//i.test(source);
  const path = remote ? null : markdownFileTarget(workspace, documentPath, source)?.path;
  const src = useWorkspaceImage(workspace, path);
  return remote ? source : src;
}

export function useWorkspaceImage(workspace: string, path: string | null | undefined, container?: RefObject<HTMLElement | null>) {
  const [image, setImage] = useState<{ workspace: string; path: string; src: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const load = () => {
      void readWorkspaceImage(workspace, path).then(src => { if (live) setImage({ workspace, path, src }); }, () => { if (live) setImage(null); });
    };
    // Native reads allocate the full data URL, even for a lazy <img>. Defer
    // them until the message actually scrolls into view.
    let observer: IntersectionObserver | undefined;
    if (container?.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        if (!live || !entry.isIntersecting) return;
        observer?.disconnect();
        load();
      });
      observer.observe(container.current);
    } else load();
    return () => { live = false; observer?.disconnect(); };
  }, [workspace, path, container]);
  return image?.workspace === workspace && image.path === path ? image.src : undefined;
}
