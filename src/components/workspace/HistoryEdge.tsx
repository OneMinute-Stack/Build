import { useEffect, useRef } from "react";

// Observe the actual scroll container, including the assistant home screen
// where the list and composer share a scroller.
export default function HistoryEdge({ cursor, loading, onLoad, earlier = false }: {
  cursor: string | null; loading: boolean; onLoad: () => void; earlier?: boolean;
}) {
  const edge = useRef<HTMLDivElement>(null);
  const load = useRef(onLoad);
  load.current = onLoad;
  useEffect(() => {
    const element = edge.current;
    if (!cursor || !element) return;
    let root = element.parentElement;
    while (root && !/^(auto|scroll)$/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) load.current();
    }, { root, rootMargin: earlier ? "80px 0px 0px" : "0px 0px 80px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, earlier]);
  if (!cursor) return null;
  return <div ref={edge} className="chat-history-edge" role="status">
    {loading && (earlier ? "Loading earlier messages…" : "Loading conversations…")}
  </div>;
}
