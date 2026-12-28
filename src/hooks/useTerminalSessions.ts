import { useCallback, useEffect, useRef, useState } from "react";
import { terminalShells, type TerminalSession, type TerminalShell } from "../services/terminal";

export function useTerminalSessions(notify: (message: string) => void) {
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [shells, setShells] = useState<TerminalShell[]>([]);
  const [shell, setShell] = useState("default");
  const current = useRef(sessions); current.current = sessions;
  useEffect(() => {
    if (!visible || shells.length) return;
    let disposed = false;
    void terminalShells().then(value => { if (!disposed) setShells(value); }).catch(error => { if (!disposed) notify(String(error)); });
    return () => { disposed = true; };
  }, [visible, shells.length, notify]);
  const open = useCallback((path = "", profile = shell) => {
    if (current.current.length >= 16) { notify("Close a terminal before opening another (limit: 16)."); return; }
    const session = { id: crypto.randomUUID(), path, shell: profile, name: shells.find(item => item.id === profile)?.name ?? "Terminal" };
    current.current = [...current.current, session];
    setSessions(current.current); setActive(session.id); setVisible(true);
  }, [shell, shells, notify]);
  function toggle() {
    if (!current.current.length) open();
    else setVisible(value => !value);
  }
  function close(id: string) {
    const next = current.current.filter(session => session.id !== id);
    current.current = next; setSessions(next);
    setActive(value => value === id ? next[next.length - 1]?.id ?? null : value);
    if (!next.length) setVisible(false);
  }
  function reorder(id: string, targetId: string, after: boolean) {
    setSessions(sessions => {
      const session = sessions.find(item => item.id === id);
      if (!session || id === targetId || !sessions.some(item => item.id === targetId)) return sessions;
      const next = sessions.filter(item => item.id !== id);
      const index = next.findIndex(item => item.id === targetId);
      next.splice(index + (after ? 1 : 0), 0, session);
      return next;
    });
  }
  const update = useCallback((id: string, patch: Partial<Pick<TerminalSession, "name" | "exited">>) => {
    setSessions(sessions => sessions.map(session => session.id === id ? { ...session, ...patch } : session));
  }, []);
  return { sessions, active, visible, shells, shell, setShell, open, close, reorder, toggle, update, select: setActive, hide: () => setVisible(false) };
}
