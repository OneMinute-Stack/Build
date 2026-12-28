import { useInlineEditDismiss } from "../../hooks/useInlineEditDismiss";
import { useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from "react";
import { ChevronRight, ChevronDown, Eye, EyeOff, Lock, Unlock, Group, Component, Hash, Square, Circle, Type, Image } from "lucide-react";
import type { DesignNode, DesignOperation } from "../../services/designs/model";
import { isGroupNode, layerDisplayName } from "../../services/designs/tree";
import DesignContextMenu from "./DesignContextMenu";
type Props = { collapsed: Set<string>; setCollapsed: Dispatch<SetStateAction<Set<string>>>; nodes: DesignNode[]; selected: string[]; onSelect: (id: string, additive: boolean) => void; onApply: (operation: DesignOperation) => boolean; ancestorLocked?: boolean; depth?: number };
export default function DesignLayers({ collapsed, setCollapsed, nodes, selected, onSelect, onApply, ancestorLocked = false, depth = 0 }: Props) {
  const [editing, setEditing] = useState<string | null>(null), [name, setName] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null), finishing = useRef(false);
  function rename(node: DesignNode) { if (ancestorLocked || node.locked) return; finishing.current = false; setName(layerDisplayName(node)); setEditing(node.id); }
  function finish(node: DesignNode, cancel = false) {
    if (finishing.current) return;
    finishing.current = true;
    const trimmed = name.trim();
    if (!cancel && trimmed && trimmed !== layerDisplayName(node) && !onApply({ type: "patch", ids: [node.id], patch: { name: trimmed } })) { finishing.current = false; return; }
    setEditing(null);
  }
  const renameInput = useInlineEditDismiss<HTMLInputElement>(!!editing, () => setEditing(null));
  const menuNode = nodes.find(node => node.id === menu?.id);
  return <><ul className="design-layers">{nodes.map(node => {
    const locked = ancestorLocked || node.locked, expanded = !collapsed.has(node.id), active = selected.includes(node.id);
    const Icon = node.componentId ? Component : isGroupNode(node) ? Group : ({ frame: Hash, rectangle: Square, ellipse: Circle, text: Type, image: Image, icon: Component })[node.kind];
    return <li key={node.id}><div ref={menu?.id === node.id ? anchor : undefined} className={`design-layer-row${active ? " active" : ""}${node.hidden ? " is-hidden" : ""}`} style={{ "--layer-depth": depth } as CSSProperties} onContextMenu={event => { if (editing) return; event.preventDefault(); event.stopPropagation(); onSelect(node.id, false); setMenu({ id: node.id, x: event.clientX, y: event.clientY }); }}>
      {node.children.length > 0 ? <button className="design-layer-action design-layer-disclosure" aria-label={`${expanded ? "Collapse" : "Expand"} ${node.name}`} aria-expanded={expanded} onClick={() => setCollapsed(current => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}>{expanded ? <ChevronDown /> : <ChevronRight />}</button> : <span className="design-layer-disclosure" />}
      <Icon className="design-layer-icon" aria-hidden="true" />
      {editing === node.id ? <input className="design-layer-rename" aria-label={`Rename ${layerDisplayName(node)}`} value={name} ref={renameInput} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onBlur={() => finish(node)} onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); finish(node, event.key === "Escape"); } }} /> : <button className="design-layer-name" aria-pressed={active} onClick={event => onSelect(node.id, event.shiftKey)} onDoubleClick={() => rename(node)} onKeyDown={event => { if (event.key === "F2") { event.preventDefault(); rename(node); } }} title={layerDisplayName(node)}>{layerDisplayName(node)}</button>}
      <div className="design-layer-controls">
        <button className={`design-layer-action${node.hidden ? " persistent" : ""}`} aria-label={`${node.hidden ? "Show" : "Hide"} ${node.name}`} disabled={locked} onClick={() => onApply({ type: "patch", ids: [node.id], patch: { hidden: !node.hidden } })}>{node.hidden ? <EyeOff /> : <Eye />}</button>
        <button className={`design-layer-action${locked ? " persistent" : ""}`} aria-label={`${node.locked ? "Unlock" : "Lock"} ${node.name}`} disabled={ancestorLocked} onClick={() => onApply({ type: "patch", ids: [node.id], patch: { locked: !node.locked } })}>{locked ? <Lock /> : <Unlock />}</button>
      </div>
    </div>{node.children.length > 0 && expanded && <DesignLayers collapsed={collapsed} setCollapsed={setCollapsed} nodes={node.children} selected={selected} onSelect={onSelect} onApply={onApply} ancestorLocked={locked} depth={depth + 1} />}</li>;
  })}</ul>{menu && menuNode && <DesignContextMenu x={menu.x} y={menu.y} anchor={anchor} onClose={() => setMenu(null)} items={[
    { label: "Rename", disabled: ancestorLocked || menuNode.locked, action: () => rename(menuNode) },
    { label: "Send backward", disabled: ancestorLocked || menuNode.locked || nodes.indexOf(menuNode) === 0, action: () => { onApply({ type: "reorder", id: menuNode.id, direction: "backward" }); } },
    { label: "Bring forward", disabled: ancestorLocked || menuNode.locked || nodes.indexOf(menuNode) === nodes.length - 1, action: () => { onApply({ type: "reorder", id: menuNode.id, direction: "forward" }); } },
  ]} />}</>;
}
