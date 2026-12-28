import { useRef, useState, type RefObject } from "react";
import { Columns3, Rows3, Grid2X2, Plus, Minus, Eye, EyeOff, X } from "lucide-react";
import type { DesignNode } from "../../services/designs/model";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
type Grid = NonNullable<DesignNode["grid"]>;
function GridPopover({grid,anchor,onChange,onClose}: {grid:Grid;anchor:RefObject<HTMLButtonElement|null>;onChange:(grid:Grid)=>void;onClose:()=>void}) {
  const bounds = anchor.current!.getBoundingClientRect();
  const {ref,position} = useContextMenuFocus(bounds.left - 260, bounds.top, onClose, anchor);
  const mode = grid.mode ?? "grid";
  function number(label:string, value:number, min:number, max:number, update:(value:number)=>void) {
    return <label>{label}<input key={`${label}-${value}`} aria-label={label} type="number" defaultValue={value} min={min} max={max} onKeyDown={event=>{if(event.key === "Enter") event.currentTarget.blur();}} onBlur={event=>{const next=event.currentTarget.valueAsNumber;if(Number.isFinite(next)&&next>=min&&next<=max) update(next);else event.currentTarget.value=String(value);}} /></label>;
  }
  return <div ref={ref} className="design-grid-popover" role="dialog" aria-label="Layout grid settings" style={position} onKeyDown={event=>{event.stopPropagation();if(event.key === "Escape"){event.preventDefault();onClose();anchor.current?.focus();}}}>
    <header><strong>Layout grid</strong><button type="button" aria-label="Close grid settings" onClick={()=>{onClose();anchor.current?.focus();}}><X /></button></header>
    <label>Type<select aria-label="Grid type" value={mode} onChange={event=>onChange({...grid,mode:event.target.value as Grid["mode"]})}><option value="grid">Grid</option><option value="columns">Columns</option><option value="rows">Rows</option></select></label>
    {mode === "grid" ? number("Size",grid.size,4,1000,size=>onChange({...grid,size})) : <>{number("Count",grid.count??12,1,64,count=>onChange({...grid,count:Math.round(count)}))}{number("Margin",grid.margin??24,0,1000,margin=>onChange({...grid,margin}))}{number("Gutter",grid.gutter??16,0,1000,gutter=>onChange({...grid,gutter}))}</>}
    {number("Opacity (%)",Math.round(grid.opacity*100),5,100,opacity=>onChange({...grid,opacity:opacity/100}))}
  </div>;
}
export default function DesignGridSettings({grid,onChange,disabled}: {grid:DesignNode["grid"];onChange:(grid:Grid|null)=>void;disabled:boolean}) {
  const [open,setOpen]=useState(false);
  const anchor=useRef<HTMLButtonElement>(null);
  const mode=grid?.mode??"grid", Icon=mode === "columns" ? Columns3 : mode === "rows" ? Rows3 : Grid2X2;
  return <section className="design-grid-settings"><header><h3>Layout grid</h3>{!grid && <button type="button" aria-label="Add layout grid" title="Add layout grid" disabled={disabled} onClick={()=>onChange({size:16,visible:true,opacity:0.25})}><Plus /></button>}</header>
    {grid && <div className="design-grid-row"><button ref={anchor} className="design-grid-summary" type="button" aria-label="Edit layout grid" aria-expanded={open} aria-haspopup="dialog" disabled={disabled} onClick={()=>setOpen(value=>!value)}><Icon /><span>{mode === "grid" ? `${grid.size}px grid` : `${grid.count??12} ${mode}`}</span></button><button type="button" disabled={disabled} aria-label={grid.visible?"Hide grid":"Show grid"} title={grid.visible?"Hide grid":"Show grid"} onClick={()=>onChange({...grid,visible:!grid.visible})}>{grid.visible?<Eye />:<EyeOff />}</button><button type="button" disabled={disabled} aria-label="Remove grid" title="Remove grid" onClick={()=>{setOpen(false);onChange(null);}}><Minus /></button></div>}
    {grid && open && !disabled && <GridPopover grid={grid} anchor={anchor} onChange={onChange} onClose={()=>setOpen(false)} />}
  </section>;
}
