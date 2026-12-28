import { useRef, useState } from "react";
import TerminalMenu from "./TerminalMenu";
import { useTerminalSession } from "../../hooks/useTerminalSession";
import { useTerminalResize } from "../../hooks/useTerminalResize";
import { useTerminalReorder } from "../../hooks/useTerminalReorder";
import type { useTerminalSessions } from "../../hooks/useTerminalSessions";
import type { TerminalSession } from "../../services/terminal";
import "./TerminalPanel.css";

type Icon = "terminal" | "plus" | "chevron" | "trash" | "expand" | "close";
function TerminalIcon({ icon }: { icon: Icon }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {icon === "terminal" && <><rect x="4" y="5" width="16" height="14" rx="2" /><path d="m8 9 3 3-3 3m5 0h3" /></>}
    {icon === "plus" && <path d="M12 5v14M5 12h14" />}
    {icon === "chevron" && <path d="m7 10 5 5 5-5" />}
    {icon === "trash" && <><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" /></>}
    {icon === "expand" && <path d="M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7" />}
    {icon === "close" && <path d="m6 6 12 12M6 18 18 6" />}
  </svg>;
}
type Controller = ReturnType<typeof useTerminalSessions>;
function TerminalSurface({ workspace, session, visible, update, notify }: { workspace: string; session: TerminalSession; visible: boolean; update: Controller["update"]; notify: (message: string) => void }) {
  const host = useTerminalSession(workspace, session, visible, update, notify);
  return <div ref={host} className="terminal-surface" hidden={!visible} role="tabpanel" aria-label={session.name} />;
}
export default function TerminalPanel({ workspace, terminals, notify }: { workspace: string; terminals: Controller; notify: (message: string) => void }) {
  const resize = useTerminalResize();
  const reorder = useTerminalReorder(terminals.reorder);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const active = terminals.sessions.find(session => session.id === terminals.active);
  const draggedSession = terminals.sessions.find(session => session.id === reorder.dragging);
  const label = (name: string) => name.replace(/^Default \((.+)\)$/, "$1");
  return <section className="terminal-panel" aria-label="Integrated terminal" hidden={!terminals.visible} style={{ height: resize.height }}>
    <div className="terminal-resizer" role="separator" aria-label="Terminal height" aria-orientation="horizontal" aria-valuenow={Math.round(resize.height)} aria-valuemin={100} aria-valuemax={Math.round(window.innerHeight * 0.7)} tabIndex={0} onPointerDown={resize.onPointerDown} onPointerMove={resize.onPointerMove} onPointerUp={resize.onPointerUp} onKeyDown={resize.onKeyDown} />
    <div className="terminal-toolbar">
      <span className="terminal-heading">Terminal</span>
      <div className="terminal-actions">
        {terminals.sessions.length === 1 && <span className="terminal-session-name"><TerminalIcon icon="terminal" />{label(active?.name ?? "Terminal")}</span>}
        <button aria-label="New terminal" title="New terminal" onClick={() => terminals.open()}><TerminalIcon icon="plus" /></button>
        <button ref={menuButton} aria-label="More terminal options" title="More terminal options" aria-haspopup="menu" aria-expanded={menu !== null} onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 260, y: rect.bottom + 6 });
        }}><TerminalIcon icon="chevron" /></button>
        <button aria-label="Terminate terminal" title="Terminate terminal" disabled={!terminals.active} onClick={() => terminals.active && terminals.close(terminals.active)}><TerminalIcon icon="trash" /></button>
        <button aria-label="Toggle panel size" title="Toggle panel size" aria-pressed={resize.expanded} onClick={resize.toggleExpanded}><TerminalIcon icon="expand" /></button>
        <button aria-label="Hide terminal" title="Hide terminal (Ctrl+`)" onClick={terminals.hide}><TerminalIcon icon="close" /></button>
      </div>
    </div>
    <div className="terminal-body">
      <div className="terminal-content">{terminals.sessions.map(session => <TerminalSurface key={session.id} workspace={workspace} session={session} visible={terminals.visible && session.id === terminals.active} update={terminals.update} notify={notify} />)}</div>
      {terminals.sessions.length > 1 && <div ref={reorder.list} className="terminal-session-list" aria-label="Terminal sessions" onClickCapture={reorder.onClickCapture}>
        {terminals.sessions.map((session, index) => <div key={session.id} data-terminal-id={session.id} className={`terminal-session-row${session.id === terminals.active ? " active" : ""}${session.id === reorder.dragging ? " dragging" : ""}${session.id === reorder.target?.id ? reorder.target.after ? " drop-after" : " drop-before" : ""}`}>
          <button className="terminal-session-select" aria-pressed={session.id === terminals.active} title={`${session.path || workspace}\nDrag to reorder · Alt+↑/↓ to move`} onPointerDown={event => reorder.onPointerDown(event, session.id)} onPointerMove={reorder.onPointerMove} onPointerUp={reorder.onPointerUp} onPointerCancel={reorder.onPointerCancel} onLostPointerCapture={reorder.onPointerCancel} onKeyDown={event => {
            if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const after = event.key === "ArrowDown";
            const target = terminals.sessions[index + (after ? 1 : -1)];
            if (target) terminals.reorder(session.id, target.id, after);
          }} onClick={() => terminals.select(session.id)}><TerminalIcon icon="terminal" /><span>{index + 1}: {label(session.name)}{session.exited ? " · Exited" : ""}</span></button>
          <button className="terminal-session-close" aria-label={`Close terminal ${index + 1}`} title="Close terminal" onClick={() => terminals.close(session.id)}><TerminalIcon icon="trash" /></button>
        </div>)}
      </div>}
    </div>
    {terminals.visible && draggedSession && reorder.pointer && <div className="terminal-drag-preview" aria-hidden="true" style={{ left: Math.max(8, Math.min(reorder.pointer.x + 14, window.innerWidth - 228)), top: Math.max(8, Math.min(reorder.pointer.y + 14, window.innerHeight - 48)) }}>
      <TerminalIcon icon="terminal" />
      <span>{label(draggedSession.name)}</span>
    </div>}
    {menu && terminals.visible && <TerminalMenu position={menu} shells={terminals.shells} onOpen={shell => { setMenu(null); terminals.open("", shell); }} onClose={() => setMenu(null)} onDismiss={() => { setMenu(null); menuButton.current?.focus(); }} />}
  </section>;
}
