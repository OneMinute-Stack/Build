import { useEffect, useRef, useState } from 'react';
import type { AgentItem } from '../services/chat/native';
import { progressView, type AgentProgress } from '../services/chat/progress';

// This clock updates only the small status component; it never polls a provider.
export function useAgentProgress(progress: AgentProgress | null | undefined, provider: string, waiting: boolean, preparing: boolean, items: AgentItem[]) {
  const [now, setNow] = useState(Date.now);
  const attachedAt = useRef(now);
  const waitStarted = useRef<number | null>(null);
  if (!waiting) waitStarted.current = null;
  else waitStarted.current ??= Date.now();
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const current = progress ?? { phase: 'waiting' as const, since: attachedAt.current, lastEventAt: attachedAt.current };
  const view = progressView(current, provider, Math.max(now, current.lastEventAt), waiting, preparing, items);
  return waiting ? { ...view, elapsed: Math.floor(Math.max(0, now - waitStarted.current!) / 1000) } : view;
}
