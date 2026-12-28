import { useState } from "react";
import { useDesignToolbarOverflow } from "../../hooks/useDesignToolbarOverflow";
import DesignContextMenu, { type DesignMenuItem } from "./DesignContextMenu";
import { Square, Type, Frame, MousePointer2, Hand, Undo2, Redo2, Copy, Trash2, Group, Ungroup, MoreHorizontal, ChevronDown, type LucideIcon } from "lucide-react";
import type { useDesignActions } from "../../hooks/useDesignActions";
export default function DesignToolbar({ actions, hand, setHand, placementKind, canUndo, canRedo, undo, redo, selectedCount, canUngroup }: { actions: ReturnType<typeof useDesignActions>; hand: boolean; placementKind?: string; setHand: (value: boolean) => void; canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void; selectedCount: number; canUngroup: boolean; }) {
  const tools: { label: string; title?: string; Icon: LucideIcon; pressed?: boolean; disabled?: boolean; action?: () => void; children?: DesignMenuItem[] }[] = [
    { label: "Select tool", title: "Select (V)", Icon: MousePointer2, pressed: !hand && !placementKind, action: () => setHand(false) },
    { label: "Hand tool", title: "Pan (H or hold Space)", Icon: Hand, pressed: hand, action: () => setHand(true) },
    { label: "Shape tools", Icon: Square, pressed: placementKind === "rectangle" || placementKind === "ellipse", children: [
      { label: "Rectangle", shortcut: "R", action: () => actions.insert("rectangle") },
      { label: "Ellipse", shortcut: "O", action: () => actions.insert("ellipse") },
    ] },
    { label: "Add text", title: "Text (T)", Icon: Type, pressed: placementKind === "text", action: () => actions.insert("text") },
    { label: "Frame tools", Icon: Frame, pressed: placementKind === "frame", children: [
      { label: "Frame", shortcut: "F", action: () => actions.insert("frame") },
      { label: "Desktop frame", action: () => actions.addFrame("desktop") },
      { label: "Mobile frame", action: () => actions.addFrame("mobile") },
    ] },
    { label: "Undo design edit", Icon: Undo2, disabled: !canUndo, action: undo },
    { label: "Redo design edit", Icon: Redo2, disabled: !canRedo, action: redo },
    { label: "Duplicate selection", Icon: Copy, disabled: !selectedCount, action: actions.duplicate },
    { label: "Delete selection", Icon: Trash2, disabled: !selectedCount, action: actions.remove },
    { label: "Group selection", Icon: Group, disabled: selectedCount < 2, action: actions.group },
    { label: "Ungroup selection", Icon: Ungroup, disabled: !canUngroup, action: actions.ungroup },
  ];
  const { ref, visibleCount } = useDesignToolbarOverflow(tools.length);
  const [menu, setMenu] = useState<{ x: number; y: number; label: string } | null>(null);
  const overflow = tools.slice(visibleCount);
  const menuItems = menu?.label === "More design tools" ? overflow.map(tool => ({ label: tool.label, disabled: tool.disabled, checked: tool.pressed, action: tool.action, children: tool.children })) : tools.find(tool => tool.label === menu?.label)?.children;
  function openMenu(label: string, button: HTMLButtonElement, count: number) {
    const bounds = button.getBoundingClientRect();
    setMenu(menu?.label === label ? null : { label, x: bounds.right - 232, y: bounds.top - count * 28 - 16 });
  }
  return <><div ref={ref} className="design-toolbar" tabIndex={-1}>
    <div className="design-toolbar-tools" role="toolbar" aria-label="Design tools">
      {tools.slice(0, visibleCount).map(({ label, title, Icon, pressed, disabled, action, children }) => <button key={label} className={children ? "design-toolbar-dropdown" : undefined} aria-label={label} title={title ?? label} aria-pressed={pressed} disabled={disabled} aria-haspopup={children ? "menu" : undefined} aria-expanded={children ? menu?.label === label : undefined} onClick={event => { if (children) openMenu(label, event.currentTarget, children.length); else action?.(); }}><Icon />{children && <ChevronDown className="design-tool-chevron" />}</button>)}
      {overflow.length > 0 && <button aria-label="More design tools" title="More tools" aria-haspopup="menu" aria-expanded={!!menu} onClick={event => openMenu("More design tools", event.currentTarget, overflow.length)}><MoreHorizontal /></button>}
    </div>
  </div>{menu && !!menuItems?.length && <DesignContextMenu {...menu} anchor={ref} onClose={() => setMenu(null)} items={menuItems} />}</>;
}
