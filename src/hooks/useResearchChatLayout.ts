import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

// Keep one mounted chat while its layer moves between the editor and workspace
// bounds. A portal avoids clipping by editor/terminal panels during expansion.
export function useResearchChatLayout(anchor: RefObject<HTMLDivElement | null>, fullscreen: boolean, open: boolean) {
  const [root] = useState(() => anchor.current?.closest<HTMLElement>('.workspace') ?? null);
  const [bounds, setBounds] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const element = anchor.current;
    if (!element || !root || !open) return;
    const main = element.closest<HTMLElement>('.workspace-main') ?? element.parentElement!;
    const expanded = fullscreen;
    const covered = expanded ? [...main.children].filter((child): child is HTMLElement => child instanceof HTMLElement && !child.inert) : [];
    if (expanded) {
      root.classList.add('research-chat-expanded');
      covered.forEach(child => { child.inert = true; });
    }
    const measure = () => {
      const rect = (expanded ? main : element).getBoundingClientRect();
      setBounds(rect.width && rect.height ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(main);
    observer.observe(root);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      if (expanded) {
        root.classList.remove('research-chat-expanded');
        covered.forEach(child => { child.inert = false; });
      }
    };
  }, [anchor, fullscreen, open, root]);
  return { root, bounds };
}
