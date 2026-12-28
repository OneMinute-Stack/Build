import { appStorage } from "./appStorage.ts";
export type BrowserActivity = { url: string; title: string; visitedAt: number };
export const browserHistoryKey = "oms.browser.recentActivities";
export const browserHistoryLimit = 8;

export function activityUrl(value: string): string | null {
  try {
    if (value.length > 4096) return null;
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    // Authentication/consent redirects are not useful destinations to revisit.
    if (["accounts.google.com", "accounts.youtube.com", "consent.google.com", "consent.youtube.com"].includes(url.hostname)) return null;
    if (["google.com", "www.google.com"].includes(url.hostname)) {
      if (url.pathname === "/setprefs") return null;
      // Store the search, not Google's session and theme-redirect parameters.
      if (url.pathname === "/search" && url.searchParams.has("q")) return `https://www.google.com/search?q=${encodeURIComponent(url.searchParams.get("q")!)}`;
    }
    return url.href;
  } catch { return null; }
}
export function readBrowserHistory(): BrowserActivity[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(browserHistoryKey) ?? "[]");
    if (!Array.isArray(data)) return [];
    const entries = compactActivities(data.filter((item): item is BrowserActivity => item && typeof item.url === "string" && typeof item.title === "string" && typeof item.visitedAt === "number" && Number.isFinite(new Date(item.visitedAt).getTime())));
    // Migrate previously saved per-page history as well as the visible list.
    const serialized = JSON.stringify(entries);
    if (serialized !== JSON.stringify(data)) {
      try { appStorage.setItem(browserHistoryKey, serialized); } catch { /* Keep the compact list usable in memory. */ }
    }
    return entries;
  } catch { return []; }
}
export function recordBrowserActivity(entries: BrowserActivity[], url: string, title: string, visitedAt = Date.now()): BrowserActivity[] {
  const normalized = activityUrl(url);
  if (!normalized) return entries;
  return compactActivities([{ url: normalized, title, visitedAt }, ...entries]);
}

function activitySite(value: string): string {
  const url = new URL(value);
  const host = url.hostname.replace(/^(?:www\.|m\.|mobile\.)/, "");
  if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) return "youtube.com";
  return host + (url.port ? `:${url.port}` : "");
}

function compactActivities(entries: BrowserActivity[]): BrowserActivity[] {
  const seen = new Set<string>();
  return [...entries].sort((a, b) => b.visitedAt - a.visitedAt).flatMap(entry => {
    const url = activityUrl(entry.url);
    if (!url) return [];
    const site = activitySite(url);
    if (seen.has(site)) return [];
    seen.add(site);
    return [{ url, title: entry.title.trim().slice(0, 160) || new URL(url).hostname, visitedAt: entry.visitedAt }];
  }).slice(0, browserHistoryLimit);
}

export function clearBrowserHistory() {
  appStorage.removeItem(browserHistoryKey);
  window.dispatchEvent(new Event("build-browser-history-cleared"));
}
