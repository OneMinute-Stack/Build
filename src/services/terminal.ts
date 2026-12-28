import { invoke, Channel } from "@tauri-apps/api/core";

export type TerminalShell = { id: string; name: string; path: string };
export type TerminalSession = { id: string; path: string; shell: string; name: string; exited?: boolean };
export type TerminalEvent = { type: "data"; data: number[] } | { type: "exit"; code: number | null } | { type: "error"; message: string };
export const terminalShells = () => invoke<TerminalShell[]>("terminal_shells");
export const closeTerminal = (id: string) => invoke<void>("terminal_close", { id });
export const resizeTerminal = (id: string, cols: number, rows: number) => invoke<void>("terminal_resize", { id, cols, rows });
export const writeTerminal = (id: string, data: string) => invoke<void>("terminal_write", { id, data });
export const acknowledgeTerminal = (id: string, bytes: number) => invoke<void>("terminal_ack", { id, bytes });
export function createTerminal(workspace: string, session: TerminalSession, cols: number, rows: number, onEvent: (event: TerminalEvent) => void) {
  const output = new Channel<TerminalEvent>();
  output.onmessage = onEvent;
  return invoke<string>("terminal_create", { workspace, path: session.path, id: session.id, shell: session.shell, cols, rows, output });
}
