import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
import type { TerminalShell } from "../../services/terminal";

export default function TerminalMenu({ position, shells, onOpen, onClose, onDismiss }: { position: { x: number; y: number }; shells: TerminalShell[]; onOpen: (shell?: string) => void; onClose: () => void; onDismiss: () => void }) {
  const { ref, position: fitted } = useContextMenuFocus(position.x, position.y, onClose);
  return <div ref={ref} className="terminal-menu" role="menu" aria-label="New terminal" style={fitted} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onDismiss(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <button role="menuitem" onClick={() => onOpen()}><span>New Terminal</span><small>Start in your project folder</small></button>
    {shells.length > 0 && <><div role="separator" /><div className="terminal-menu-heading">Open with a shell</div>
      {shells.map(shell => <button role="menuitem" key={shell.id} title={shell.path} onClick={() => onOpen(shell.id)}><span>{shell.name.replace(/^Default \((.+)\)$/, "$1")}</span>{shell.id === "default" && <small>Your system default</small>}</button>)}
    </>}
  </div>;
}
