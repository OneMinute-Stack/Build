import type { KeyboardEvent } from "react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
import type { ExplorerMenu } from "../../hooks/useExplorerContextMenu";
export type ExplorerAction = "terminal" | "new-file" | "new-folder" | "reveal" | "cut" | "copy" | "paste" | "copy-path" | "copy-relative" | "rename" | "delete";
export default function ExplorerContextMenu({ menu, multiple, canPaste, onAction, onClose, onShortcut }: { menu: ExplorerMenu; multiple: boolean; canPaste: boolean; onAction: (action: ExplorerAction) => void; onClose: () => void; onShortcut: (event: KeyboardEvent<HTMLElement>) => boolean }) {
  const { ref, position } = useContextMenuFocus(menu.x, menu.y, onClose);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl+";
  const alt = mac ? "⌥" : "Alt+";
  const groups: { label: string; action: ExplorerAction; shortcut?: string; disabled?: boolean }[][] = [
    [{ label: "New File…", action: "new-file" }, { label: "New Folder…", action: "new-folder" }, { label: mac ? "Reveal in Finder" : /Win/.test(navigator.platform) ? "Reveal in File Explorer" : "Reveal in File Manager", action: "reveal", shortcut: `${alt}${mod}R` }],
    [{ label: "Open in Integrated Terminal", action: "terminal" }],
    [{ label: "Cut", action: "cut", shortcut: `${mod}X`, disabled: !menu.entry.path }, { label: "Copy", action: "copy", shortcut: `${mod}C`, disabled: !menu.entry.path }, { label: "Paste", action: "paste", shortcut: `${mod}V`, disabled: !canPaste }],
    [{ label: "Copy Path", action: "copy-path", shortcut: `${alt}${mod}C` }, { label: "Copy Relative Path", action: "copy-relative", shortcut: `${alt}${mac ? "⇧" : "Shift+"}${mod}C` }],
    [{ label: "Rename…", action: "rename", shortcut: mac ? "↵" : "F2", disabled: multiple || !menu.entry.path }, { label: "Delete", action: "delete", shortcut: mac ? "⌘⌫" : "Delete", disabled: !menu.entry.path }],
  ];
  return <div ref={ref} role="menu" aria-label={`Actions for ${menu.entry.name}`} className="explorer-context-menu" style={position} onContextMenu={event => event.preventDefault()} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(); return; }
    if (onShortcut(event)) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    {groups.map((group, index) => <div key={index} role="none">{index > 0 && <div role="separator" />}{group.map(item => <button type="button" role="menuitem" key={item.action} disabled={item.disabled} onClick={() => onAction(item.action)}><span>{item.label}</span><kbd>{item.shortcut}</kbd></button>)}</div>)}
  </div>;
}
