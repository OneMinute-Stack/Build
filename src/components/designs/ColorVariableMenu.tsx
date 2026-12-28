import type { RefObject } from "react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
export type ColorVariableOption = { id: string; name: string; color: string };
export default function ColorVariableMenu({ options, anchor, onSelect, onClose, label }: { options: ColorVariableOption[]; anchor: RefObject<HTMLButtonElement | null>; onSelect: (color: string) => void; onClose: () => void; label: string }) {
  const bounds = anchor.current!.getBoundingClientRect();
  const {ref, position} = useContextMenuFocus(bounds.left - 220, bounds.top, onClose, anchor);
  return <div ref={ref} className="color-variable-menu" role="menu" aria-label={`${label} variables`} style={position} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); anchor.current?.focus(); onClose(); return; }
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : event.key === "ArrowUp" ? (index + items.length - 1) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); items[next]?.focus(); }
  }}>{options.map(option => <button type="button" role="menuitem" key={option.id} onClick={() => {onSelect(option.color); anchor.current?.focus(); onClose();}}><i style={{background:option.color}} /><span>{option.name}</span><small>{option.color}</small></button>)}</div>;
}
