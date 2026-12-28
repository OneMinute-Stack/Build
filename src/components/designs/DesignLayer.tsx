import { useInlineEditDismiss } from "../../hooks/useInlineEditDismiss";
import { DesignGradientStroke, textGradientStyle } from "./DesignGradient";
import { useContext } from "react";
import { DesignFontContext } from "./DesignFontContext";
import "./DesignFonts.css";
import DesignDeviceFrame from "./DesignDeviceFrame";
import ModelLayer from "./DesignModel";
import CreativePreview from "./creative/CreativePreview";
import DesignIcon from "./DesignIcon";
import DesignImage from "./DesignImage";
import { nodeAppearanceMode, resolveNodeAppearance } from "../../services/designs/appearance";
import { isGroupNode } from "../../services/designs/tree";
import DesignGridOverlay from "./DesignGridOverlay";
import { useEffect, useRef, useState } from "react";
import type { DesignNode, DesignOperation } from "../../services/designs/model";
import { nodeStyle } from "./nodeStyle";
export type BoundsPreview = Record<string, DesignNode["bounds"] & { fontSize?: number; contentsScale?: number; scaledNode?: DesignNode }>;
function TextEditor({ node, onChange, onFinish }: { node: DesignNode; onChange: (text: string, historyGroup: string) => void; onFinish: () => void }) {
  const finished = useRef(false);
  const original = useRef(node.text ?? ""), group = useRef(crypto.randomUUID());
  const [text, setText] = useState(node.text ?? "");
  const ref = useInlineEditDismiss<HTMLTextAreaElement>(true, () => finish());
  function finish(cancel = false) { if (!finished.current) { finished.current = true; if (cancel) onChange(original.current, group.current); onFinish(); } }
  return <textarea ref={ref} className="design-text-editor" aria-label={`Edit ${node.name}`} value={text} maxLength={100000} onChange={event => { setText(event.target.value); onChange(event.target.value, group.current); }} onPointerDown={event => event.stopPropagation()} onBlur={() => finish()} onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") { event.preventDefault(); finish(true); } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); finish(); } }} />;
}
export default function DesignLayer({ node, parent, selected, preview, editText, timelineAncestor = false, mode = "light", locked = false, onSelect, onApply }: { node: DesignNode; parent: DesignNode | null; selected: string[]; preview: BoundsPreview; editText?: string | null; timelineAncestor?: boolean; mode?: "light" | "dark"; locked?: boolean; onSelect: (id: string, additive: boolean) => void; onApply: (operation: DesignOperation) => boolean }) {
  const fonts = useContext(DesignFontContext);
  const [interacting, setInteracting] = useState(false);
  const [editing, setEditing] = useState(editText === node.id);
  const element = useRef<HTMLDivElement>(null);
  const isLocked = locked || node.locked, active = selected.includes(node.id);
  const modelSelected = !!node.model3d && active && selected.length === 1 && !isLocked && !node.hidden;
  useEffect(() => { if (!active || isLocked || (node.model3d && !modelSelected)) setInteracting(false); }, [active, isLocked, modelSelected, node.model3d]);
  if (node.hidden) return null;
  node = preview[node.id]?.scaledNode ?? node;
  const isGroup = isGroupNode(node);
  mode = nodeAppearanceMode(node, mode);
  const style = nodeStyle(resolveNodeAppearance(node, mode), parent, preview[node.id] ?? node.bounds, fonts);
  if (preview[node.id]) { style.width = preview[node.id].width; style.height = preview[node.id].height; style.flex = "0 0 auto"; if (preview[node.id].fontSize !== undefined) style.fontSize = preview[node.id].fontSize; }
  if (node.timeline || timelineAncestor) style.cursor = "pointer";
  const children = node.children.map(child => <DesignLayer key={child.id} node={child} parent={node} mode={mode} selected={selected} preview={preview} editText={editText} timelineAncestor={timelineAncestor || !!node.timeline} locked={isLocked} onSelect={onSelect} onApply={onApply} />);
  return <div ref={element} className={`design-node design-node-${node.kind}${isGroup ? " design-node-group" : ""}${active ? " selected" : ""}${isLocked ? " locked" : ""}`} data-design-node={node.id} data-design-timeline={node.timeline?.trigger} data-design-slot={node.semantics?.slot} data-layout={node.layout.mode} data-kind={node.kind} data-device={node.device} role="button" tabIndex={isLocked && !node.timeline ? -1 : 0} aria-label={node.timeline ? node.name : `Select ${node.name}`} title={node.timeline ? "Click to play · Double-click to edit" : undefined} aria-pressed={node.timeline ? undefined : active} style={style}
    onKeyDown={event => { if (event.target === event.currentTarget && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); onSelect(node.id, event.shiftKey); if (node.kind === "text" && !isLocked) setEditing(true); if (modelSelected && !event.shiftKey) setInteracting(true); } }}
    onDoubleClick={event => { if (!isLocked) { event.stopPropagation(); onSelect(node.id, false); if (node.kind === "text") setEditing(true); if (node.code) setInteracting(true); } }}>
    {node.kind === "frame" && node.layout.mode === "free" && !parent && !isGroup && <span className="design-frame-label">{node.name}</span>}
    {node.kind === "text" && <><span style={{ ...textGradientStyle(node), visibility: editing ? "hidden" : undefined }}>{node.text || "\u200b"}</span>{editing && !isLocked && <TextEditor node={node} onChange={(text, historyGroup) => { if (text !== (node.text ?? "")) onApply({ type: "patch", ids: [node.id], patch: { text }, historyGroup }); }} onFinish={() => setEditing(false)} />}</>}
    {node.model3d && <ModelLayer model={node.model3d} name={node.name} selected={modelSelected}
      interactive={interacting} enter={() => setInteracting(true)} exit={model3d => {
      if (model3d) onApply({ type: "patch", ids: [node.id], patch: { model3d } });
      setInteracting(false); element.current?.focus();
    }} />}
    {node.code && <CreativePreview code={node.code} background={resolveNodeAppearance(node, mode).style.fill} mode={mode} interactive={interacting && !timelineAncestor && !node.timeline} onExit={()=>{setInteracting(false);element.current?.focus();}} />}
    {node.kind === "icon" && <DesignIcon node={node} />}
    {node.kind === "image" && <DesignImage node={node} />}
    {node.device ? <DesignDeviceFrame mode={mode} background={String(style.background ?? "transparent")}>{children}</DesignDeviceFrame> : children}
    <DesignGradientStroke node={node} />
    <DesignGridOverlay node={node} />
    {active && !isLocked && selected.length === 1 && !editing && (["nw", "ne", "sw", "se"] as const).map(handle => <span key={handle} data-resize={handle} className={`design-resize-handle ${handle}`} aria-hidden="true" />)}
  </div>;
}
