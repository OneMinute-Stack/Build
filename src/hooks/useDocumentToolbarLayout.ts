import { useLayoutEffect, useRef, useState } from "react";

// Matches the compact control sizes in ResearchWorkspace.css. Observe the pane,
// not the window, so split-view resizing also updates the overflow menu.
export function useDocumentToolbarLayout(groups: readonly number[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const groupKey = groups.join(",");
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      let available = entry.contentRect.width - 207;
      let visible = 0;
      for (let index = 0; index < groups.length; index++) {
        const size = 30 + (index > 0 && groups[index] !== groups[index - 1] ? 11 : 0);
        if (available < size) break;
        available -= size; visible++;
      }
      setCount(visible);
    });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [groupKey]);
  return { ref, count };
}
