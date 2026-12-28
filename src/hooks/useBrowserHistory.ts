import { appStorage } from "../services/appStorage.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { activityUrl, browserHistoryKey, readBrowserHistory, recordBrowserActivity, type BrowserActivity } from "../services/browserHistory";

export function useBrowserHistory() {
  const [activities, setActivities] = useState(readBrowserHistory);
  const current = useRef(activities);
  useEffect(() => {
    const refresh = () => { current.current = readBrowserHistory(); setActivities(current.current); };
    const storage = (e: StorageEvent) => { if (e.key === browserHistoryKey) refresh(); };
    window.addEventListener("build-browser-history-cleared", refresh);
    window.addEventListener("storage", storage);
    return () => { window.removeEventListener("build-browser-history-cleared", refresh); window.removeEventListener("storage", storage); };
  }, []);
  const commit = useCallback((next: BrowserActivity[]) => {
    current.current = next;
    setActivities(next);
    try { appStorage.setItem(browserHistoryKey, JSON.stringify(next)); } catch { /* Still usable in memory if storage is unavailable. */ }
  }, []);
  const record = useCallback((url: string, title: string) => {
    const next = recordBrowserActivity(current.current, url, title);
    if (next !== current.current) commit(next);
  }, [commit]);
  const updateTitle = useCallback((url: string, title: string) => {
    const normalized = activityUrl(url), trimmed = title.trim().slice(0, 160);
    if (!trimmed || !current.current.some(entry => entry.url === normalized && entry.title !== trimmed)) return;
    commit(current.current.map(entry => entry.url === normalized ? { ...entry, title: trimmed } : entry));
  }, [commit]);
  const remove = useCallback((url: string) => {
    commit(current.current.filter(entry => entry.url !== url));
  }, [commit]);
  return { activities, record, updateTitle, remove };
}
