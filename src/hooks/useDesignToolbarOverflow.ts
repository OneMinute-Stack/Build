import { useLayoutEffect, useRef, useState } from "react";

export function useDesignToolbarOverflow(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(count);
  useLayoutEffect(() => {
    const bar = ref.current, stage = bar?.parentElement;
    if (!bar || !stage) return;
    const measure = () => {
      const available = Math.max(0, stage.clientWidth - 24 - 12);
      // Icon buttons are 32px, with a 2px gap.
      const fullWidth = count * 34 - 2;
      setVisibleCount(available >= fullWidth ? count : Math.max(0, Math.min(count - 1, Math.floor((available - 32) / 34))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [count]);
  return { ref, visibleCount };
}
