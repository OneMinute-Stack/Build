import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import DesignContextMenu, { type DesignMenuItem, type MenuToggle } from "../designs/DesignContextMenu";
import "../designs/Designs.css";
export type WorkspaceOption = { value: string; checked?: boolean; action?: () => void; label: string; description?: string; group?: string; disabled?: boolean; shortcut?: string; icon?: DesignMenuItem["icon"] };
export default function WorkspaceSelect({ label, value, options, placeholder = "Select", disabled = false, onChange, onOpen, title, iconOnly = false, menuClassName = "", selectedToggle }: {
  label: string; value: string; options: WorkspaceOption[]; placeholder?: string; disabled?: boolean;
  onChange: (value: string) => void; onOpen?: () => void; title?: string; iconOnly?: boolean; menuClassName?: string;
  selectedToggle?: MenuToggle;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  function open() { const rect = anchor.current!.getBoundingClientRect(); setPosition({ x: rect.left, y: rect.bottom + 4 }); onOpen?.(); }
  const selected = options.find(option => option.value === value);
  const Icon = selected?.icon;
  const buttonLabel = iconOnly && selected ? `${label} · ${selected.label}` : label;
  return <div ref={anchor} className="workspace-select" data-value={value} tabIndex={-1}>
    <button type="button" aria-label={buttonLabel} title={title ?? buttonLabel} aria-haspopup="menu" aria-expanded={!!position} disabled={disabled} onClick={() => position ? setPosition(null) : open()} onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); open(); } }}>
      {Icon && <Icon aria-hidden="true" />}
      {!iconOnly && <><span>{selected?.label ?? placeholder}</span>
        {selectedToggle?.active && <selectedToggle.icon className="workspace-select-indicator" aria-hidden="true" />}
        <ChevronDown /></>}
    </button>
    {position && createPortal(<div className={`workspace-select-menu ${menuClassName}`}><DesignContextMenu label={label} {...position} anchor={anchor} onClose={() => setPosition(null)} items={options.length ? options.map(option => ({
      label: option.label, description: option.description, icon: option.icon, group: option.group, shortcut: option.shortcut,
      checked: option.checked ?? (option.action ? undefined : option.value === value), disabled: option.disabled,
      toggle: option === selected ? selectedToggle : undefined,
      action: option.action ?? (() => onChange(option.value)),
    })) : [{label: placeholder, disabled: true}]} /></div>, anchor.current!.closest(".workspace") ?? document.body)}
  </div>;
}
