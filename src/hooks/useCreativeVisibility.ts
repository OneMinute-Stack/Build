import { useEffect, useRef, useState } from 'react';
export function useCreativeVisibility(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [intersecting, setIntersecting] = useState(false), [visible, setVisible] = useState(!document.hidden), [reduced, setReduced] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setIntersecting(entry.isIntersecting && entry.intersectionRatio > 0));
    if (ref.current) observer.observe(ref.current);
    const visibility = () => setVisible(!document.hidden);
    const media = matchMedia('(prefers-reduced-motion: reduce)'); const motion = () => setReduced(media.matches); motion();
    document.addEventListener('visibilitychange', visibility); media.addEventListener('change', motion);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', visibility); media.removeEventListener('change', motion); };
  }, []);
  return { ref, active: enabled && visible && intersecting, reduced };
}
