import { usePreference } from "./usePreferences";
import { readPreferences } from "../services/settings/preferences";
import { terminalTypography } from "../services/settings/typography";
import { useEffect, useRef } from "react";
import type { Terminal } from "@xterm/xterm";
import { acknowledgeTerminal, closeTerminal, createTerminal, resizeTerminal, writeTerminal, type TerminalSession } from "../services/terminal";
import "@xterm/xterm/css/xterm.css";

export function useTerminalSession(workspace: string, session: TerminalSession, visible: boolean, update: (id: string, patch: Partial<Pick<TerminalSession, "name" | "exited">>) => void, notify: (message: string) => void) {
  const font = usePreference("font"), fontSize = usePreference("fontSize");
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const fitVisible = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false;
    let exited = false;
    let ready = false;
    let frame = 0;
    let observer: ResizeObserver | undefined;
    let writes = Promise.resolve();
    let resizes = Promise.resolve();
    // Each mount gets its own native ID, including React StrictMode remounts.
    const nativeId = crypto.randomUUID();
    const report = (error: unknown) => { if (!disposed && !exited) notify(`Terminal: ${String(error)}`); };
    const cleanupNative = () => { void closeTerminal(nativeId).catch(error => console.error("Terminal cleanup failed", error)); };
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (disposed || !host.current) return;
      const style = getComputedStyle(host.current);
      const term = new Terminal({ disableStdin: true, cursorBlink: true, scrollback: 3000, ...terminalTypography(readPreferences()),
        theme: { red: style.getPropertyValue("--terminal-red").trim(), brightRed: style.getPropertyValue("--terminal-red").trim(), background: style.getPropertyValue("--ws-panel").trim(), foreground: style.getPropertyValue("--ws-text").trim(), cursor: style.getPropertyValue("--ws-text").trim(), selectionBackground: style.getPropertyValue("--ws-border").trim() },
      });
      terminal.current = term;
      const fit = new FitAddon(); term.loadAddon(fit); term.open(host.current);
      const fitNow = () => {
        if (disposed || !host.current?.clientWidth || !host.current?.clientHeight) return;
        fit.fit();
      };
      fitVisible.current = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fitNow); };
      observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fitNow); });
      observer.observe(host.current);
      fitNow();
      term.onResize(({ cols, rows }) => {
        if (ready && !exited) resizes = resizes.then(() => { if (!disposed && !exited) return resizeTerminal(nativeId, cols, rows); }).catch(report);
      });
      term.attachCustomKeyEventHandler(event => {
        if (event.ctrlKey && !event.metaKey && !event.altKey && event.code === "Backquote") return false;
        // Leave copy/paste to the browser. Ctrl+C without a selection remains SIGINT.
        if ((event.metaKey || (event.ctrlKey && event.shiftKey)) && ["c", "v"].includes(event.key.toLowerCase())) return false;
        return true;
      });
      term.onData(data => {
        if (!ready || exited || disposed) return;
        writes = writes.then(async () => {
          for (let offset = 0; offset < data.length;) {
            if (disposed || exited) return;
            let end = Math.min(offset + 8192, data.length);
            if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
            await writeTerminal(nativeId, data.slice(offset, end)); offset = end;
          }
        }).catch(report);
      });
      try {
        const name = await createTerminal(workspace, { ...session, id: nativeId }, term.cols, term.rows, event => {
          if (disposed) return;
          if (event.type === "data") term.write(new Uint8Array(event.data), () => { if (!disposed) void acknowledgeTerminal(nativeId, event.data.length).catch(report); });
          else if (event.type === "exit") {
            exited = true; term.options.disableStdin = true;
            term.write(`\r\n[Process exited${event.code === null ? "" : ` with code ${event.code}`}]\r\n`);
            update(session.id, { exited: true });
          } else { notify(`Terminal: ${event.message}`); }
        });
        if (disposed) { cleanupNative(); return; }
        ready = true; term.options.disableStdin = exited; update(session.id, { name });
        await resizeTerminal(nativeId, term.cols, term.rows).catch(report);
      } catch (error) {
        if (disposed) return;
        report(error); exited = true; term.options.disableStdin = true;
        term.writeln("Unable to start terminal. Close this tab and try again."); update(session.id, { exited: true });
      }
    })().catch(report);
    return () => {
      disposed = true; cancelAnimationFrame(frame); observer?.disconnect();
      terminal.current?.dispose(); terminal.current = null; fitVisible.current = () => {};
      cleanupNative();
    };
  }, [workspace, session.id, session.path, session.shell, update, notify]);
  useEffect(() => {
    if (!terminal.current) return;
    terminal.current.options = terminalTypography({ font, fontSize });
    fitVisible.current();
  }, [font, fontSize]);
  useEffect(() => { if (visible) fitVisible.current(); }, [visible]);
  return host;
}
