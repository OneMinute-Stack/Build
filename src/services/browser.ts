import { websiteUrl } from "./browserShortcuts";
import { invoke, isTauri } from "@tauri-apps/api/core";
export type BrowserTab = { preview?: { owner: string; origin: string; approved: boolean }; id: string; title: string; url: string; loading: boolean; loadId: number; error: string; notice?: string; forwardFromHome?: boolean; previous?: { url: string; title: string };
  /** The tab whose website opened this one. It may close it again. */
  opener?: string;
  /** Opened by a website and still without a page. */
  empty?: boolean };
export type BrowserOpened = { id: string; opener: string; url: string };
export type BrowserDownload = { id: string; key: number; name: string; state: "started" | "saved" | "failed" };
export type BrowserUpdate = { id: string; title?: string | null; url?: string | null; loading?: boolean | null; error?: string | null; notice?: string };
export type BrowserCitationRequest = { id: string; url: string; passage?: string };
export type BrowserCitationUpdate = { id: string; requestId: string; message: string };
export type BrowserBounds = { x: number; y: number; width: number; height: number; viewportWidth: number };
// One queue across workspace mounts: cleanup always precedes subsequent creation.
let pending: Promise<unknown> = Promise.resolve();
function command<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error("The integrated browser is available in the desktop app."));
  const next = pending.then(() => invoke<T>(name, args));
  pending = next.catch(() => {});
  return next;
}
export const browserAction = (id: string, action: "navigate" | "takeOver" | "close" | "back" | "forward" | "reload", url?: string, citation?: BrowserCitationRequest) => command<void>("browser_action", { id, action, url: url ?? null, citation: citation ?? null });
export const browserLayout = (active: string | null, bounds: BrowserBounds | null, light: boolean) => command<void>("browser_layout", { active, bounds, light });
export const showDownload = (key: number) => invoke<void>("browser_show_download", { key });
/** Sign out of every website and delete what they saved. */
export const clearWebsiteData = () => invoke<void>("browser_clear");
export function browserAddress(input: string): string {
  const text = input.trim();
  if (!text) throw new Error("Enter a website or a search query.");
  if (/^https?:/i.test(text)) return websiteUrl(text).href;
  if (!/\s/.test(text) && /^(?:[^/:]+\.[^/:]+|localhost|\[[^\]]+\])(?::\d+)?(?:[/?#]|$)/i.test(text)) return websiteUrl(text).href;
  if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/\s/.test(text)) throw new Error("Only HTTP and HTTPS addresses are supported.");
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}
export function newBrowserTab(): BrowserTab { return { id: crypto.randomUUID(), title: "New tab", url: "", loading: false, loadId: 0, error: "" }; }
