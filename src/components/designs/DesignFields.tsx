import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { expandHex } from "../../services/brandKit/color";
import DesignContextMenu from "./DesignContextMenu";
import BrandColorPicker from "./BrandColorPicker";
import type { ColorVariableOption } from "./ColorVariableMenu";
export function NumberField({ label, prefix, value, onChange, min, max, step = 1, disabled = false, presets }: { presets?: readonly number[]; label: string; prefix?: ReactNode; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; disabled?: boolean }) {
  const [menu, setMenu] = useState<{x:number;y:number}|null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const displayedValue = Number(value.toFixed(2));
  const field = <label className="inspector-number" title={label}><span>{prefix ?? label}</span><input key={value} aria-label={label} type="number" defaultValue={displayedValue} min={min} max={max} step={step} disabled={disabled} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={event => { const input = event.currentTarget; if (!input.value || !Number.isFinite(input.valueAsNumber) || (min !== undefined && input.valueAsNumber < min) || (max !== undefined && input.valueAsNumber > max)) { input.value = String(displayedValue); return; } const next = input.valueAsNumber;
    if (next !== displayedValue) onChange(next);
    input.value = String(Number(next.toFixed(2))); }} />{label.endsWith("(%)") && <span>%</span>}</label>;
  if (!presets) return field;
  return <div className="inspector-number-select" ref={anchor} tabIndex={-1}>{field}<button type="button" aria-label={`${label} presets`} title={`${label} presets`} aria-haspopup="menu" aria-expanded={!!menu} disabled={disabled} onClick={event => { const bounds=event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : {x:bounds.right-88,y:bounds.bottom+4}); }}><ChevronDown /></button>{menu && <DesignContextMenu label={`${label} presets`} x={menu.x} y={menu.y} anchor={anchor} items={presets.map(size=>({label:String(size),checked:size===value,action:()=>onChange(size)}))} onClose={()=>setMenu(null)} />}</div>;
}
export function ColorField({ label, value, onChange, disabled, variables, zeroOpacity = false }: { zeroOpacity?: boolean; label: string; value: string; onChange: (value: string, group: string) => void; disabled: boolean; variables: ColorVariableOption[] }) {
  const [draft, setDraft] = useState(value);
  const group = useRef(crypto.randomUUID());
  useEffect(() => setDraft(value), [value]);
  return <div className="design-color-field" onPointerDownCapture={() => { group.current = crypto.randomUUID(); }} onFocusCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) group.current = crypto.randomUUID(); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !/^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(draft)) setDraft(value); }}><BrandColorPicker zeroOpacity={zeroOpacity} variables={variables} label={label} value={draft} disabled={disabled} onChange={color => { setDraft(color); if (/^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(color) && color !== value) onChange(color, group.current); }} /><label className="inspector-paint-opacity" title={`${label} color opacity`}><input aria-label={`${label} color opacity (%)`} type="number" min={0} max={100} key={value} defaultValue={value.length === 9 ? Math.round(parseInt(value.slice(7), 16) / 255 * 100) : 100} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={event => { const opacity = event.currentTarget.valueAsNumber; if (!Number.isFinite(opacity) || opacity < 0 || opacity > 100) { event.currentTarget.value = String(value.length === 9 ? Math.round(parseInt(value.slice(7),16) / 255 * 100) : 100); return; } onChange(expandHex(value).slice(0,7) + Math.round(opacity / 100 * 255).toString(16).padStart(2,"0"), group.current); }} /><span>%</span></label></div>;
}
