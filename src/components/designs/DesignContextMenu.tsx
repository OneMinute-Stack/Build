import { Fragment, useState, type RefObject, type ComponentType, type SVGProps } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Circle, Copy, CopyPlus, Frame, Group, Layers, Lock, Maximize, Plus, Redo2, Scissors, Square, Trash2, Type, Undo2, Ungroup, Unlock, ClipboardPaste, type LucideIcon } from "lucide-react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
export type MenuToggle = { label: string; icon: LucideIcon; active: boolean; action: () => void };
export type DesignMenuItem = { label: string; description?: string; icon?: ComponentType<SVGProps<SVGSVGElement>>; disabled?: boolean; action?: () => void; children?: DesignMenuItem[]; group?: string; shortcut?: string; checked?: boolean; toggle?: MenuToggle };
const icons: Record<string, LucideIcon> = { Undo:Undo2, Redo:Redo2, Copy, Cut:Scissors, Paste:ClipboardPaste, Duplicate:CopyPlus, Delete:Trash2, Lock, Unlock, Group, Ungroup, Insert:Plus, Arrange:Layers, Rectangle:Square, Ellipse:Circle, Text:Type, Frame, "Bring forward":ArrowUp, "Send backward":ArrowDown, "Fit to view":Maximize };
type Submenu = {item:DesignMenuItem; x:number;y:number;trigger:HTMLButtonElement};
function MenuSurface({x,y,items,label,onClose,onFinish,submenu=false}: {x:number;y:number;items:DesignMenuItem[];label:string;onClose:()=>void;onFinish:()=>void;submenu?:boolean}) {
  const {ref,position}=useContextMenuFocus(x,y,onClose);
  const [sub,setSub]=useState<Submenu|null>(null);
  function open(item:DesignMenuItem,trigger:HTMLButtonElement) {
    if(!item.children || item.disabled) {setSub(null);return;}
    if(sub?.item.label===item.label) return;
    const bounds=trigger.getBoundingClientRect(), menu=ref.current!.getBoundingClientRect();
    setSub({item,trigger,x:menu.right+236<=innerWidth-8?menu.right-2:menu.left-230,y:bounds.top-4});
  }
  return <div ref={ref} className="design-context-menu" role="menu" aria-label={label} style={position} onPointerDown={event=>event.stopPropagation()} onContextMenu={event=>event.preventDefault()} onKeyDown={event=>{
    event.stopPropagation();
    if(event.key === "Escape" || event.key === "Tab" || (submenu && event.key === "ArrowLeft")){event.preventDefault();onClose();return;}
    const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')];
    const current=document.activeElement as HTMLButtonElement, index=buttons.indexOf(current);
    if(event.key === "ArrowRight"){const item=items.find(item=>item.label===current?.dataset.label);if(item?.children){event.preventDefault();open(item,current);}return;}
    const next=event.key === "ArrowDown"?(index+1)%buttons.length:event.key === "ArrowUp"?(index+buttons.length-1)%buttons.length:event.key === "Home"?0:event.key === "End"?buttons.length-1:-1;
    if(next>=0){event.preventDefault();setSub(null);buttons[next]?.focus();}
  }}>{items.map((item,index)=>{const Icon=item.icon ?? icons[item.label];const toggle=item.toggle;return <Fragment key={item.label}>
    {index>0 && item.group !== items[index-1].group && <div role="separator" className="design-menu-divider"/>}
    <button type="button" data-label={item.label} className={toggle ? "design-menu-with-toggle" : undefined} role={item.checked === undefined?"menuitem":"menuitemcheckbox"} aria-checked={item.checked} aria-haspopup={item.children?"menu":undefined} aria-expanded={item.children?sub?.item.label===item.label:undefined} disabled={item.disabled} onMouseEnter={event=>open(item,event.currentTarget)} onClick={event=>{if(item.children){open(item,event.currentTarget);return;}onFinish();item.action?.();}}>
      {Icon?<Icon aria-hidden="true"/>:<span className="design-menu-icon"/>}<span className="design-menu-label">{item.label}{item.description && <small>{item.description}</small>}</span>{item.shortcut && <kbd>{item.shortcut}</kbd>}{item.checked && <Check className="design-menu-trailing" aria-hidden="true"/>}{item.children && <ChevronRight className="design-menu-trailing" aria-hidden="true"/>}
    </button>
    {toggle && <button type="button" className="design-menu-toggle" role="menuitemcheckbox" aria-checked={toggle.active}
      aria-label={toggle.label} title={toggle.label} disabled={item.disabled} onClick={() => { onFinish(); toggle.action(); }}>
      <toggle.icon aria-hidden="true" />
    </button>}
  </Fragment>;})}{sub && <MenuSurface key={sub.item.label} x={sub.x} y={sub.y} items={sub.item.children!} label={sub.item.label} submenu onFinish={onFinish} onClose={()=>{setSub(null);sub.trigger.focus({preventScroll:true});}}/>}</div>;
}
export default function DesignContextMenu({x,y,anchor,items,onClose,label="Canvas actions"}: {label?:string;x:number;y:number;anchor:RefObject<HTMLElement|null>;items:DesignMenuItem[];onClose:()=>void}) {
  function close(){onClose();anchor.current?.focus({preventScroll:true});}
  return <MenuSurface x={x} y={y} items={items} label={label} onClose={close} onFinish={close}/>;
}
