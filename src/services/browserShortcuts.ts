import { appStorage } from "./appStorage.ts";
export type BrowserShortcut = { name: string; url: string };
export const browserShortcutsKey = "oms.browser.shortcuts";
const defaultShortcuts: BrowserShortcut[] = [
  { name: "GitHub", url: "https://github.com/" },
  { name: "YouTube", url: "https://www.youtube.com/" },
  { name: "Wikipedia", url: "https://www.wikipedia.org/" },
];

// Bare project server addresses normally use HTTP. Keep explicit schemes intact.
export function websiteUrl(text: string): URL {
  const local = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(text);
  const url = new URL(/^https?:\/\//i.test(text) ? text : (local ? "http://" : "https://") + text);
  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1";
  return url;
}

export function browserShortcut(name: string, address: string): BrowserShortcut | null {
  const text = address.trim();
  if (!text || text.length > 4096) return null;
  try {
    const absolute = /^https?:\/\//i.test(text);
    const url = websiteUrl(text);
    if (url.username || url.password || url.href.length > 4096 || /[\\\r\n\t]/.test(text)) return null;
    if (!absolute && !url.hostname.includes(".") && url.hostname !== "localhost" && !url.hostname.startsWith("[")) return null;
    return { name: name.trim().slice(0, 80) || url.hostname.replace(/^www\./, ""), url: url.href };
  } catch {
    return null;
  }
}

export function readBrowserShortcuts(): BrowserShortcut[] {
  try {
    const saved = localStorage.getItem(browserShortcutsKey);
    if (saved === null) return [...defaultShortcuts];
    const data: unknown = JSON.parse(saved);
    // Older profiles could already have an empty list before defaults existed.
    if (Array.isArray(data) && data.length === 0) return [...defaultShortcuts];
    const entries = data && typeof data === "object" && "sites" in data ? data.sites : data;
    if (!Array.isArray(entries)) return [];
    const sites = new Map<string, BrowserShortcut>();
    for (const item of entries) {
      if (typeof item?.name !== "string" || typeof item.url !== "string") continue;
      const site = browserShortcut(item.name, item.url);
      if (site) sites.set(site.url, site);
    }
    return [...sites.values()];
  } catch {
    return [];
  }
}

export function saveBrowserShortcuts(sites: BrowserShortcut[]): string | undefined {
  try {
    // Distinguish an intentional removal of all defaults from a legacy empty list.
    appStorage.setItem(browserShortcutsKey, JSON.stringify({ sites }));
  } catch {
    return "Could not save shortcuts on this device.";
  }
}

export function addBrowserShortcut(site: BrowserShortcut): string | undefined {
  const sites = readBrowserShortcuts();
  if (sites.some(item => item.url === site.url)) return "This shortcut already exists.";
  return saveBrowserShortcuts([...sites, site]);
}
