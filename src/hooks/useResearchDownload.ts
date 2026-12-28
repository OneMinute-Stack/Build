import { useEffect, useRef, useState } from "react";

export function useResearchDownload(download: () => Promise<void>, onError: (message: string) => void) {
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);
  async function start() {
    if (pending.current) return;
    pending.current = true;
    clearTimeout(timer.current);
    setDownloaded(false);
    setDownloading(true);
    try {
      await download();
      if (mounted.current) {
        setDownloaded(true);
        timer.current = setTimeout(() => setDownloaded(false), 4000);
      }
    } catch (error) {
      if (mounted.current) onError(String(error));
    } finally {
      pending.current = false;
      if (mounted.current) setDownloading(false);
    }
  }
  return { downloading, downloaded, start };
}
