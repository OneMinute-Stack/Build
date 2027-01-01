import { moveTabBefore } from "../services/tabNavigation";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { browserAction, browserAddress, browserLayout, newBrowserTab, type BrowserTab, type BrowserDownload, type BrowserOpened, type BrowserUpdate, type BrowserCitationRequest, type BrowserCitationUpdate } from "../services/browser";

import type { PreviewController } from "../services/browserPreview";
import { useBrowserHistory } from "./useBrowserHistory";
import { useNativeShortcuts } from "./useNativeShortcuts";
import { addBrowserShortcut, browserShortcut, websiteUrl } from "../services/browserShortcuts";

const insertAfter = (tabs: BrowserTab[], id: string, tab: BrowserTab) => tabs.flatMap(item => item.id === id ? [item, tab] : [item]);
const loadTimeout = "This page took too long to load. Reload to try again.";

export function useBrowser(visible: boolean, citation?: BrowserCitationRequest, onCitationClosed?: (requestId: string, returnToSource: boolean) => void, light = false, preview?: Ref<PreviewController>) {
  const history = useBrowserHistory();
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [newBrowserTab()]);
  const [selected, setActive] = useState(tabs[0].id);
  const active = tabs.some(tab => tab.id === selected) ? selected : tabs[0].id;
  const [shortcutNotice, setShortcutNotice] = useState("");
  const [downloads, setDownloads] = useState<BrowserDownload[]>([]);
  const surface = useRef<HTMLDivElement>(null);
  const current = useRef({ tabs, active, visible, light });
  current.current = { tabs, active, visible, light };
  const owned = useRef(new Set<string>());
  const mounted = useRef(false);
  const openedCitation = useRef<string | undefined>(undefined);
  const citations = useRef(new Map<string, string>());
  // Keep the origin even after reloads/navigation clear passage-highlighting state.
  const citationOrigins = useRef(new Map<string, string>());
  const eventsReady = useRef(Promise.resolve());
  // A server can accept a connection without ever sending a document. In
  // that case the webview may report neither a load event nor a failure.
  const deadlines = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = deadlines.current;
    return () => {
      timers.forEach(timer => clearTimeout(timer));
      timers.clear();
    };
  }, []);
  useEffect(() => {
    const pending = new Set<string>();
    for (const { id, loading, loadId } of tabs) {
      if (!loading) continue;
      const key = id + ":" + loadId;
      pending.add(key);
      if (deadlines.current.has(key)) continue;
      deadlines.current.set(key, window.setTimeout(() => {
        setTabs(items => items.map(tab => tab.id === id && tab.loadId === loadId && tab.loading
          ? { ...tab, loading: false, error: loadTimeout } : tab));
      }, 30_000));
    }
    for (const [key, timer] of deadlines.current) {
      if (pending.has(key)) continue;
      clearTimeout(timer);
      deadlines.current.delete(key);
    }
  }, [tabs]);
  useNativeShortcuts(shortcut => {
    const state = current.current;
    if (!state.visible || document.hidden || document.querySelector('dialog[open]')) return;
    if (shortcut === 'browser-new-tab') add();
    else if (shortcut === 'close-tab') close(state.active);
    else if (shortcut === 'browser-reload' && state.tabs.some(tab => tab.id === state.active && tab.url)) void action('reload');
  });
  const sync = useCallback(async () => {
    if (!isTauri()) return;
    const state = current.current;
    const rect = surface.current?.getBoundingClientRect();
    const activeTab = state.tabs.find(tab => tab.id === state.active);
    // WebKit also hides the shell document when another window covers it.
    // Keep a selected preview laid out until the user changes tabs or tools.
    const show = mounted.current && state.visible && activeTab?.url && (!document.hidden || activeTab.preview) && !document.querySelector("dialog[open]") && rect && rect.width > 0 && rect.height > 0;
    await browserLayout(show ? state.active : null, show ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: window.innerWidth } : null, state.light).catch(error => {
      if (mounted.current) setTabs(tabs => tabs.map(tab => tab.id === current.current.active ? { ...tab, error: String(error) } : tab));
    });
  }, []);
  // Set the listener promise before useImperativeHandle exposes open() to the
  // first agent request. A passive effect can run after that request arrives.
  useLayoutEffect(() => {
    mounted.current = true;
    const ids = owned.current;
    const unlisten = isTauri() ? getCurrentWebview().listen<BrowserUpdate>("browser-update", ({ payload }) => {
      if (!mounted.current) return;
      const tab = current.current.tabs.find(tab => tab.id === payload.id);
      if (!tab) return;
      // Empty URL is the native Back destination for the shell's Home page.
      if (payload.url === "") {
        citations.current.delete(tab.id);
        setTabs(tabs => tabs.map(item => item.id === tab.id ? {
          id: item.id, preview: item.preview, url: "", title: "New tab", loading: false, loadId: item.loadId, error: "", forwardFromHome: true,
          // An address without a page, such as a download, leads back here. Keep the reason.
          notice: item.loading ? item.notice : undefined,
        } : item));
        return;
      }
      // The address opened no page, such as a download. The page before is back.
      const returned = payload.url && payload.url === tab.previous?.url && !payload.loading ? tab.previous.title : "";
      // Agent previews must never replace a user's visit to the same site.
      if (!tab.preview && payload.url && !returned) {
        if (payload.loading === false && payload.error === "") history.record(payload.url, payload.title || tab.title);
        else if (payload.title && !tab.loading) {
          // SPA navigation may only change the URL/title without a page-load event.
          if (payload.url !== tab.url) history.record(payload.url, payload.title);
          else history.updateTitle(payload.url, payload.title);
        }
      }
      setTabs(tabs => tabs.map(tab => tab.id !== payload.id ? tab : { ...tab,
        url: payload.url ?? tab.url, title: payload.title || returned || tab.title,
        previous: payload.url || payload.title ? undefined : tab.previous,
        forwardFromHome: payload.url ? false : tab.forwardFromHome,
        empty: tab.empty && !payload.loading,
        loadId: payload.loading && !tab.loading ? tab.loadId + 1 : tab.loadId,
        loading: payload.loading ?? tab.loading,
        error: payload.error ?? (payload.loading ? "" : tab.error),
        notice: payload.notice ?? (payload.loading && !citations.current.has(tab.id) ? undefined : tab.notice),
      }));
      if (tab.preview && !current.current.visible) void sync();
      else requestAnimationFrame(() => { if (mounted.current) sync(); });
    }) : Promise.resolve(() => {});
    const unlistenCitation = isTauri() ? getCurrentWebview().listen<BrowserCitationUpdate>("browser-citation", ({ payload }) => {
      if (!mounted.current || citations.current.get(payload.id) !== payload.requestId) return;
      setTabs(tabs => tabs.map(tab => tab.id === payload.id ? { ...tab, notice: payload.message } : tab));
    }) : Promise.resolve(() => {});
    const unlistenOpened = isTauri() ? getCurrentWebview().listen<BrowserOpened>("browser-opened", ({ payload }) => {
      const { tabs, active } = current.current;
      // Its page exists already. Nobody would close it if the tab is gone.
      if (!mounted.current || !tabs.some(tab => tab.id === payload.opener)) { void browserAction(payload.id, "close").catch(() => {}); return; }
      const loading = /^https?:/.test(payload.url);
      const tab: BrowserTab = { ...newBrowserTab(), ...payload, title: loading ? new URL(payload.url).hostname : "New tab", loading, empty: true };
      owned.current.add(tab.id);
      // The page reports to this tab before React renders it.
      current.current = { ...current.current, tabs: insertAfter(tabs, payload.opener, tab) };
      setTabs(tabs => insertAfter(tabs, payload.opener, tab));
      if (active === payload.opener) setActive(tab.id);
    }) : Promise.resolve(() => {});
    const unlistenClosed = isTauri() ? getCurrentWebview().listen<{ id: string }>("browser-closed", ({ payload }) => {
      if (mounted.current) closeOpened(payload.id);
    }) : Promise.resolve(() => {});
    const unlistenDownload = isTauri() ? getCurrentWebview().listen<BrowserDownload>("browser-download", ({ payload }) => {
      if (!mounted.current) return;
      setDownloads(items => [payload, ...items.filter(item => item.key !== payload.key)].slice(0, 3));
      // A link that opened a new tab only to download a file leaves nothing in it.
      if (payload.state !== "started" && current.current.tabs.find(tab => tab.id === payload.id)?.empty) closeOpened(payload.id);
    }) : Promise.resolve(() => {});
    let noticeTimer: ReturnType<typeof setTimeout>;
    const unlistenShortcut = isTauri() ? getCurrentWebview().listen<{ id: string; url: string }>("browser-add-shortcut", ({ payload }) => {
      const state = current.current;
      if (!mounted.current || !state.visible || document.hidden || payload.id !== state.active || document.querySelector("dialog[open]")) return;
      const tab = state.tabs.find(tab => tab.id === payload.id);
      if (!tab?.url) return;
      const site = browserShortcut(tab.title, payload.url);
      const error = site ? addBrowserShortcut(site) : "This page can't be saved.";
      setShortcutNotice(error ?? "Added to shortcuts");
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => setShortcutNotice(""), 2200);
    }) : Promise.resolve(() => {});
    const listeners = [unlisten, unlistenCitation, unlistenShortcut, unlistenOpened, unlistenClosed, unlistenDownload];
    eventsReady.current = Promise.all(listeners).then(() => {});
    return () => {
      mounted.current = false;
      for (const listener of listeners) void listener.then(stop => stop());
      clearTimeout(noticeTimer);
      for (const id of ids) void browserAction(id, "close").catch(() => {});
      ids.clear();
    };
  }, []);
  useEffect(() => { setShortcutNotice(""); }, [active, visible]);
  useEffect(() => {
    if (!visible) { sync(); return; }
    let frame = 0;
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(sync); };
    const resize = new ResizeObserver(schedule);
    if (surface.current) resize.observe(surface.current);
    // Native surfaces sit above HTML: hide them while a DOM modal is open.
    const dialogs = new MutationObserver(schedule);
    dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    window.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", schedule);
    // Queue the resolved theme before the first navigation, including citations.
    sync();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); dialogs.disconnect(); window.removeEventListener("resize", schedule); document.removeEventListener("visibilitychange", schedule); };
  }, [sync, active, visible, light, tabs.find(tab => tab.id === active)?.loading]);
  useEffect(() => {
    if (!citation || citation.id === openedCitation.current) return;
    openedCitation.current = citation.id;
    const tab = newBrowserTab();
    let parsed: URL;
    try {
      if (!/^https?:\/\//i.test(citation.url)) return;
      parsed = websiteUrl(citation.url);
      parsed.hash = parsed.hash.split(':~:')[0];
    } catch { return; }
    const url = parsed.href;
    // Local previews use ordinary navigation. Native passage highlighting is web-only.
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    const highlight = !local && citation.passage?.trim() ? { ...citation, url } : undefined;
    citations.current.set(tab.id, citation.id);
    citationOrigins.current.set(tab.id, citation.id);
    owned.current.add(tab.id);
    setTabs(tabs => [...tabs, { ...tab, url, title: parsed.hostname, loading: true, notice: highlight ? 'Locating the supporting passage…' : undefined }]);
    setActive(tab.id);
    void eventsReady.current.then(() => {
      if (mounted.current && citations.current.has(tab.id)) return browserAction(tab.id, 'navigate', url, highlight);
    }).then(() => { if (mounted.current) sync(); }).catch(error => {
      if (mounted.current) setTabs(tabs => tabs.map(value => value.id === tab.id ? { ...value, loading: false, error: String(error), notice: undefined } : value));
    });
  }, [citation, sync]);
  useImperativeHandle(preview, () => ({
    tabs, active, visible, sync,
    async open(tab, signal, select) {
      await eventsReady.current;
      signal.throwIfAborted();
      if (!mounted.current) throw Error("Browser unavailable.");
      owned.current.add(tab.id);
      setTabs(previous => previous.some(item => item.id === tab.id)
        ? previous.map(item => item.id === tab.id ? { ...tab, loadId: item.loadId + 1 } : item)
        : [...previous, tab]);
      if (select) setActive(tab.id);
      try { await browserAction(tab.id, "navigate", tab.url); }
      catch (error) {
        setTabs(previous => previous.map(item => item.id === tab.id ? { ...item, loading: false, error: String(error) } : item));
        throw error;
      }
    },
    takeOver(id) {
      // Keep the same native page and form state. Confirm revocation before
      // removing the trusted indicator that the agent has access.
      void browserAction(id, "takeOver").then(() => {
        setTabs(tabs => tabs.map(tab => tab.id === id
          ? { ...tab, preview: undefined, notice: "You’re in control. Agent access to this tab has ended." } : tab));
      }).catch(error => {
        setTabs(tabs => tabs.map(tab => tab.id === id
          ? { ...tab, error: `Could not confirm takeover. Close the tab or try again. ${String(error)}` } : tab));
      });
    },
    closePreviews(ids, previous) {
      // Functional updates also handle two agents finishing in the same frame.
      const blank = newBrowserTab();
      setTabs(tabs => {
        const remaining = tabs.filter(tab => !ids.has(tab.id));
        return remaining.length ? remaining : [blank];
      });
      setActive(id => ids.has(id) ? previous ?? "" : id);
      for (const id of ids) if (owned.current.has(id)) closeSite(id);
    },
  }), [tabs, active, visible, sync]);
  async function navigate(input: string) {
    const id = current.current.active;
    const { url: previousUrl, title: previousTitle } = current.current.tabs.find(tab => tab.id === id)!;
    const previous = { url: previousUrl, title: previousTitle };
    try {
      const url = browserAddress(input);
      citations.current.delete(id);
      owned.current.add(id);
      setTabs(tabs => tabs.map(tab => tab.id === id ? { ...tab, url, loading: true, loadId: tab.loadId + 1, error: "", notice: undefined, title: new URL(url).hostname, previous } : tab));
      await eventsReady.current;
      if (!mounted.current || !owned.current.has(id)) return;
      await browserAction(id, "navigate", url);
      if (mounted.current) sync();
    } catch (error) { if (mounted.current) setTabs(tabs => tabs.map(tab => tab.id === id ? { ...tab, url: previous.url, title: previous.title, loading: false, error: String(error) } : tab)); }
  }
  function reorder(id: string, before: string | null) {
    setTabs(tabs => moveTabBefore(tabs, id, before));
  }
  function add() { const tab = newBrowserTab(); setTabs(tabs => [...tabs, tab]); setActive(tab.id); }
  function close(id: string) {
    citations.current.delete(id);
    const origin = citationOrigins.current.get(id);
    citationOrigins.current.delete(id);
    const state = current.current;
    let next = state.tabs.filter(tab => tab.id !== id);
    if (!next.length) next = [newBrowserTab()];
    setTabs(next);
    if (state.active === id) setActive(next[Math.min(state.tabs.findIndex(tab => tab.id === id), next.length - 1)].id);
    closeSite(id);
    if (origin) onCitationClosed?.(origin, state.visible && state.active === id);
  }
  /** Only a website's own tabs may close themselves. Return to the page behind them. */
  function closeOpened(id: string) {
    const { tabs, active } = current.current;
    const opener = tabs.find(tab => tab.id === id)?.opener;
    if (!opener) return;
    close(id);
    if (active === id && tabs.some(tab => tab.id === opener)) setActive(opener);
  }
  const dismissDownload = (key: number) => setDownloads(items => items.filter(item => item.key !== key));
  function closeSite(id: string) {
    void browserAction(id, "close").then(() => owned.current.delete(id)).catch(error => {
      if (mounted.current) setTabs(tabs => tabs.map(tab => tab.id === current.current.active ? { ...tab, error: `Could not close the website: ${String(error)}` } : tab));
    });
  }
  async function action(action: "back" | "forward" | "reload") {
    const id = current.current.active;
    // Before a response arrives, native Reload targets the previous document.
    const tab = current.current.tabs.find(item => item.id === id);
    if (action === "reload" && tab?.error === loadTimeout) return navigate(tab.url);
    citations.current.delete(id);
    setTabs(tabs => tabs.map(tab => tab.id === id ? {
      ...tab, notice: undefined,
      ...(action === "reload" ? { loading: true, loadId: tab.loadId + 1, error: "" } : {}),
    } : tab));
    try { await browserAction(id, action); }
    catch (error) { if (mounted.current) setTabs(tabs => tabs.map(tab => tab.id === id ? { ...tab, loading: false, error: String(error) } : tab)); }
  }
  const dismissNotice = () => setTabs(tabs => tabs.map(tab => tab.id === current.current.active ? { ...tab, notice: undefined } : tab));
  return { dismissNotice, downloads, dismissDownload, shortcutNotice, activities: history.activities, removeActivity: history.remove, tabs, active, tab: tabs.find(tab => tab.id === active)!, surface, select: setActive, reorder, add, close, navigate, action };
}
