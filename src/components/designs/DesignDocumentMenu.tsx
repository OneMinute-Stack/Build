import type { RefObject } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
export default function DesignDocumentMenu({ name, x, y, anchor, busy, canDelete, onAction, onClose }: { name: string; x: number; y: number; anchor: RefObject<HTMLButtonElement | null>; busy: boolean; canDelete: boolean; onAction: (action: "Rename" | "Delete") => void; onClose: () => void }) {
  const { ref, position } = useContextMenuFocus(x, y, onClose, anchor);
  return <div ref={ref} className="design-document-menu" role="menu" aria-label={`Actions for ${name}`} style={position} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); anchor.current?.focus(); onClose(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <button role="menuitem" disabled={busy} onClick={() => onAction("Rename")}><Pencil />Rename</button>
    <button role="menuitem" className="design-delete" disabled={busy || !canDelete} onClick={() => onAction("Delete")}><Trash2 />Delete</button>
  </div>;
}
