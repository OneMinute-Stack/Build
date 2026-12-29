import { invoke } from "@tauri-apps/api/core";
import { providerName } from "./chat/codingThreads";
import { newBrowserTab, type BrowserTab } from "./browser";

export type PreviewContext = { signal: AbortSignal; deviceIds?: string[]; threadId?: string; previewFullAccess?: boolean; isForeground?: () => boolean };
export type PreviewToolHandler = (name: string, args: unknown, context: PreviewContext) => Promise<unknown>;

export type PreviewController = {
  tabs: BrowserTab[];
  active: string;
  visible: boolean;
  open: (tab: BrowserTab, signal: AbortSignal, select: boolean) => Promise<void>;
  takeOver: (id: string) => void;
  closePreviews: (ids: ReadonlySet<string>, previous?: string) => void;
  sync: () => Promise<void>;
};

export function previewAgent(owner: string) {
  const provider = owner.split(":", 1)[0];
  return provider === "claude" || provider === "codex" ? providerName(provider) : "Agent";
}

export function previewAddress(input: unknown) {
  if (typeof input !== "string" || input.length > 4096) throw Error("Provide a local preview URL.");
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || ["0", "1420", "1421"].includes(url.port)) {
    throw Error("Use a local HTTP(S) project server. Build's internal ports are reserved.");
  }
  return url;
}

async function until<T>(signal: AbortSignal, check: () => T | undefined | Promise<T | undefined>) {
  const deadline = Date.now() + 10000;
  do {
    signal.throwIfAborted();
    const result = await check();
    signal.throwIfAborted();
    if (result !== undefined) return result;
    await new Promise(resolve => setTimeout(resolve, 120));
  } while (Date.now() < deadline);
  throw Error("Preview timed out. Check the project server and page state.");
}

// A turn retains its own target even if the user switches tabs or tools.
// The coding session aborts its signal on completion, stop and disconnect.
type PreviewTurn = {
  access: AbortController;
  ids: Set<string>;
  previous?: string;
  target?: string;
  revealed?: boolean;
};

export function createPreviewTool(
  read: () => PreviewController | null,
  show: (foreground: boolean) => boolean,
  finish: (watching: boolean) => void,
) {
  // Each session serializes its own calls. Different sessions can run in parallel.
  const turns = new Map<AbortSignal, PreviewTurn>();
  const tool: PreviewToolHandler = async (name, args, context) => {
    if (name !== "build_browser") throw Error("Unknown browser tool.");
    const { signal } = context;
    signal.throwIfAborted();
    const turn: PreviewTurn = turns.get(signal) ?? { access: new AbortController(), ids: new Set() };
    if (!turns.has(signal)) {
      turns.set(signal, turn);
      signal.addEventListener("abort", () => {
        turns.delete(signal);
        turn.access.abort();
        if (!turn.ids.size) return;
        const browser = read();
        const watching = browser && turn.target ? turn.ids.has(browser.active) : !!turn.revealed;
        browser?.closePreviews(turn.ids, turn.previous);
        // Another agent may still be on screen.
        if (watching || !browser?.tabs.find(tab => tab.id === browser.active)?.preview) finish(watching);
      }, { once: true });
    }
    return runPreview(read, show, turn, args, { ...context, signal: turn.access.signal });
  };
  function takeOver(id: string) {
    const browser = read();
    if (!browser || browser.active !== id || !browser.tabs.find(tab => tab.id === id)?.preview) return;
    for (const turn of turns.values()) {
      if (!turn.ids.delete(id)) continue;
      // Stop polling, discard in-flight results and prevent reopening, without
      // interrupting the coding conversation or any other agent.
      turn.access.abort(Error("The user took over the preview. Stop browser actions for this turn."));
      if (turn.ids.size) browser.closePreviews(new Set(turn.ids));
      turn.ids.clear();
      break;
    }
    browser.takeOver(id);
    finish(false);
  }
  return { tool, takeOver };
}

async function runPreview(
  read: () => PreviewController | null, show: (foreground: boolean) => boolean, turn: PreviewTurn, input: unknown,
  { signal, threadId, previewFullAccess, isForeground }: PreviewContext,
) {
  signal.throwIfAborted();
  if (!threadId || !input || typeof input !== "object") throw Error("Missing preview request.");
  const args = input as Record<string, unknown>;
  if (typeof args.action !== "string" || !["open", "snapshot", "click", "fill", "wait", "scroll", "console", "screenshot", "reload"].includes(args.action)) {
    throw Error("Unsupported preview action.");
  }
  const url = args.action === "open" ? previewAddress(args.url) : undefined;
  const current = read();
  if (turn.target && !current?.tabs.some(tab => tab.id === turn.target && tab.preview?.owner === threadId)) {
    throw Error("Preview closed. Stop browser actions for this turn.");
  }
  const existing = current?.tabs.find(tab => turn.ids.has(tab.id) && tab.preview?.owner === threadId &&
    (url ? tab.preview.origin === url.origin : tab.id === turn.target));
  if (!existing && !url) throw Error("No preview for this chat. Open the project URL first, or stop if the user closed the tab.");
  if (!url && !previewFullAccess && !existing?.preview?.approved) {
    throw Error("Full access ended. Use open to request permission for this preview.");
  }
  const id = existing?.id ?? "preview-" + crypto.randomUUID();
  const origin = url?.origin ?? existing!.preview!.origin;
  const call = <T>(request: unknown) => invoke<T>("browser_preview", { id, origin, request });
  if (!previewFullAccess && !existing?.preview?.approved) {
    if (!await call<boolean>({ action: "approve", agent: previewAgent(threadId) })) throw Error("User declined live testing. Stop browser actions.");
    signal.throwIfAborted();
  }
  if (url) {
    const first = !turn.target;
    // Selection controls presentation only. A background chat can open
    // a dedicated tab without interrupting the page the user is watching.
    turn.ids.add(id);
    if (first) {
      const watchingAgent = current?.visible && current.tabs.find(tab => tab.id === current.active)?.preview;
      turn.revealed = show(!watchingAgent && isForeground?.() !== false);
    }
    const controller = await until(signal, () => read() ?? undefined);
    if (first) turn.previous = controller.tabs.find(tab => tab.id === controller.active && !tab.preview)?.id;
    if (existing && !controller.tabs.some(tab => tab.id === id)) throw Error("Preview closed.");
    const tab = { ...newBrowserTab(), id, url: url.href, title: url.hostname, loading: true,
      preview: { owner: threadId, origin, approved: !previewFullAccess || !!existing?.preview?.approved } };
    const select = first ? !!turn.revealed : controller.active === turn.target;
    turn.target = id;
    await controller.open(tab, signal, select);
    await until(signal, () => read()?.tabs.some(item => item.id === id) || undefined);
    await read()?.sync();
  }
  let request = url ? { action: "snapshot" } : args;
  return until(signal, async () => {
    const tab = read()?.tabs.find(tab => tab.id === id && tab.preview?.owner === threadId);
    if (!tab) throw Error("Preview closed.");
    const result = await call<Record<string, unknown>>(request);
    if (request.action === "reload" && result.reloading) request = { action: "snapshot" };
    if (result.pending || result.reloading) return;
    // Only the native view knows whether the current document can be used.
    // A prior navigation error or a blocked pop-up must not lock out recovery.
    const notice = tab.notice || tab.error;
    return notice && !result.notice ? { ...result, notice } : result;
  });
}
