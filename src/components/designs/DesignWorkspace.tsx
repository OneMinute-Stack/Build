import { gradientCss } from "../../services/designs/gradients";
import { useDesignFonts } from "../../hooks/useDesignFonts";
import { DesignModelContext } from "./DesignModelContext";
import { DesignFontContext } from "./DesignFontContext";
import { useDesignPlayback } from "../../hooks/useDesignPlayback";
import DesignSelectionSize from "./DesignSelectionSize";
import { useDesignPlacement } from "../../hooks/useDesignPlacement";
import DesignPlacementPreview from "./DesignPlacementPreview";
import DesignContextMenu, { type DesignMenuItem } from "./DesignContextMenu";
import { canvasSelectionTarget, isLocked, locateNode, selectedRoots } from "../../services/designs/tree";
import type { ScreenPreviews } from "../../services/designAI/screenPreviews";
import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CopyMinus, Minus, Plus, Maximize, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useDesignViewport } from "../../hooks/useDesignViewport";
import { useDesignGestures } from "../../hooks/useDesignGestures";
import { useDesignActions } from "../../hooks/useDesignActions";
import type { DesignView } from "../../hooks/useDesignDocuments";
import { DEFAULT_DESIGN_CANVAS_BACKGROUND, designDiagnostics, flattenNodes, type DesignDocument, type DesignNode, type DesignOperation } from "../../services/designs/model";
import DesignLayer from "./DesignLayer";
import DesignLayers from "./DesignLayers";
import DesignInspector from "./DesignInspector";
import DesignToolbar from "./DesignToolbar";
import "./Designs.css";
export default function DesignWorkspace({ previews, workspace, document, views, busy, dirty, onApply, onSave, onUndo, onRedo, canUndo, canRedo, layers, setLayers, insertion, onInsertionStarted, focusNodeId }: { previews: ScreenPreviews; focusNodeId?: string; insertion?: DesignNode; onInsertionStarted?: () => void; layers: boolean; setLayers: (value: boolean) => void; workspace: string; document: DesignDocument; views: Map<string, DesignView>; busy: boolean; dirty: boolean; onApply: (operation: DesignOperation) => boolean; onSave: () => void; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean }) {
  const [modelTools, setModelTools] = useState<HTMLDivElement | null>(null);
  const modelContext = useMemo(() => ({ workspace, tools: modelTools }), [workspace, modelTools]);
  const fonts = useDesignFonts(document.id, document.fonts);
  const [contextMenu, setContextMenu] = useState<{x:number;y:number} | null>(null);
  const nodes = useMemo(() => flattenNodes(document.nodes), [document.nodes]);
  const hasLayers = document.nodes.length > 0;
  const [collapsedLayers, setCollapsedLayers] = useState<Set<string>>(new Set());
  const draft = useSyncExternalStore(previews.subscribe, () => previews.get(document));
  const viewport = useDesignViewport(document.id, views, document.nodes, draft?.node);
  const selected = (Array.isArray(viewport.view.selected) ? viewport.view.selected : []).filter(id => nodes.some(node => node.id === id));
  const [inspector, setInspector] = useState(true), [hand, setHand] = useState(false);
  const gestures = useDesignGestures(workspace, document, { ...viewport, view: { ...viewport.view, selected } }, onApply, hand);
  function undo() { gestures.cancel(); onUndo(); }
  function redo() { gestures.cancel(); onRedo(); }
  const placement = useDesignPlacement(workspace, document, viewport, onApply);
  const playback = useDesignPlayback(document, viewport.canvas, () => !hand && !gestures.space.current && !placement.tool, id => { gestures.cancel(); viewport.select([id]); });
  const actions = useDesignActions(document, selected, viewport.select, onApply, undo, redo, tool => { gestures.cancel(); setHand(false); placement.begin(tool); }, () => {
    const rect = viewport.canvas.current?.getBoundingClientRect();
    const { x, y, zoom } = viewport.view;
    return { x: -x / zoom, y: -y / zoom, width: (rect?.width ?? 800) / zoom, height: (rect?.height ?? 600) / zoom };
  });
  useLayoutEffect(() => {
    if (!insertion) return;
    playback.stop(); gestures.cancel(); setHand(false); placement.begin({ kind: "frame", template: insertion });
    onInsertionStarted?.();
  }, [insertion]);
  useLayoutEffect(() => { if (focusNodeId) viewport.focus(focusNodeId); }, [focusNodeId]);
  function chooseHand(value: boolean) { placement.cancel(); setHand(value); }
  const diagnostics = useMemo(() => designDiagnostics(document), [document]);
  const selectionLocked = selected.some(id => {const item = locateNode(document.nodes,id); return item ? isLocked(item) : false;});
  const lockTargets = selectedRoots(document, selected);
  const unlockSelection = lockTargets.some(item => item.node.locked);
  const lockUnavailable = !lockTargets.length || lockTargets.some(item => item.ancestors.some(ancestor => ancestor.locked));
  function toggleSelectionLock() {
    gestures.cancel();
    onApply({type:"patch", ids:lockTargets.map(item => item.node.id), patch:{locked:!unlockSelection}});
  }
  const single = selected.length === 1 ? nodes.find(node => node.id === selected[0]) : null;
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
  const selectedLocation = single ? locateNode(document.nodes, single.id) : null;
  const selectedIndex = selectedLocation?.siblings.findIndex(node => node.id === single?.id) ?? -1;
  const menuItems: DesignMenuItem[] = [
    {label:"Undo",group:"history",shortcut:`${modifier}Z`,disabled:!canUndo,action:undo},
    {label:"Redo",group:"history",shortcut:`${modifier}⇧Z`,disabled:!canRedo,action:redo},
    ...(selected.length ? [{label:"Copy",group:"clipboard",shortcut:`${modifier}C`,action:()=>{void actions.copyToClipboard();}}] : []),
    {label:"Paste",group:"clipboard",shortcut:`${modifier}V`,disabled:selectionLocked,action:()=>{void actions.pasteFromClipboard();}},
    ...(selected.length ? [
      {label:"Duplicate",group:"clipboard",shortcut:`${modifier}D`,disabled:selectionLocked,action:actions.duplicate},
      ...(selected.length>1 ? [{label:"Group",group:"structure",shortcut:`${modifier}G`,disabled:selectionLocked,action:actions.group}] : []),
      ...(single?.kind === "frame" && single.layout.mode === "free" && single.children.length ? [{label:"Ungroup",group:"structure",shortcut:`${modifier}⇧G`,disabled:selectionLocked,action:actions.ungroup}] : []),
      {label:"Arrange",group:"structure",disabled:!single || selectionLocked,children:[
        {label:"Bring forward",disabled:!selectedLocation || selectedIndex >= selectedLocation.siblings.length-1 || !!selectedLocation.siblings[selectedIndex+1]?.locked,action:()=>{if(single) onApply({type:"reorder",id:single.id,direction:"forward"});}},
        {label:"Send backward",disabled:selectedIndex<=0 || !!selectedLocation?.siblings[selectedIndex-1]?.locked,action:()=>{if(single) onApply({type:"reorder",id:single.id,direction:"backward"});}},
      ]},
      {label:unlockSelection?"Unlock":"Lock",group:"structure",disabled:lockUnavailable,action:toggleSelectionLock},
      {label:"Delete",group:"structure",shortcut:"⌫",disabled:selectionLocked,action:actions.remove},
    ] : []),
    {label:"Insert",group:"canvas",disabled:selectionLocked,children:[
      {label:"Rectangle",shortcut:"R",action:()=>actions.insert("rectangle")},
      {label:"Ellipse",shortcut:"O",action:()=>actions.insert("ellipse")},
      {label:"Text",shortcut:"T",action:()=>actions.insert("text")},
      {label:"Frame",shortcut:"F",action:()=>actions.insert("frame")},
    ]},
    {label:"Fit to view",group:"canvas",shortcut:"0",action:viewport.fit},
  ];
  return <DesignModelContext value={modelContext}><DesignFontContext value={fonts.aliases}><div className="design-workspace" data-design-document={document.id} data-design-revision={document.revision} onCopy={actions.copy} onPaste={actions.paste} onKeyDown={event => {
    if (actions.keydown(event) || event.nativeEvent.isComposing || (event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code === "Space") { event.preventDefault(); gestures.space.current = true; }
    else if (event.key.toLowerCase() === "h") chooseHand(true);
    else if (event.key.toLowerCase() === "v") chooseHand(false);
    else if (event.key === "0") viewport.fit();
    else if (event.key === "+" || event.key === "=") viewport.zoom(1.2);
    else if (event.key === "-") viewport.zoom(1 / 1.2);
    else if (event.key === "Escape") { playback.stop(); gestures.cancel(); placement.cancel(); viewport.select([]); }
    else return;
    event.preventDefault(); event.stopPropagation();
  }} onKeyUp={event => { if (event.code === "Space") gestures.space.current = false; }}>
    {contextMenu && <DesignContextMenu {...contextMenu} anchor={viewport.canvas} onClose={() => setContextMenu(null)} items={menuItems} />}
    {fonts.errors.map(error => <div role="alert" key={error}>{error}</div>)}
    {playback.error && <div role="alert">{playback.error}</div>}
    {actions.clipboardError && <div role="status">{actions.clipboardError}</div>}

    <div className="design-editor">{hasLayers && layers && <aside className="design-layer-panel" aria-label="Design layers"><div className="design-panel-heading"><button aria-label="Hide layers" aria-expanded={true} onClick={() => setLayers(false)}><PanelLeftClose /></button><h3>Layers</h3><button type="button" aria-label="Collapse all layers" title="Collapse all layers" onClick={() => setCollapsedLayers(new Set(nodes.filter(node => node.children.length > 0).map(node => node.id)))}><CopyMinus aria-hidden="true" /></button></div><DesignLayers collapsed={collapsedLayers} setCollapsed={setCollapsedLayers} nodes={document.nodes} selected={selected} onSelect={gestures.select} onApply={onApply} /></aside>}
      <div className="design-stage"><DesignToolbar actions={actions} hand={hand} setHand={chooseHand} placementKind={placement.tool?.template ? "component" : placement.tool?.kind} canUndo={canUndo} canRedo={canRedo} undo={undo} redo={redo} selectedCount={selected.length} canUngroup={single?.kind === "frame" && single.layout.mode === "free" && single.children.length > 0} />{hasLayers && !layers && <button className="design-panel-reopen left" aria-label="Show layers" aria-expanded={false} onClick={() => setLayers(true)}><PanelLeftOpen /></button>}{!inspector && <button className="design-panel-reopen right" aria-label="Show design inspector" aria-expanded={false} onClick={() => setInspector(true)}><PanelRightOpen /></button>}<div ref={viewport.canvas} data-design-playing={playback.playing} onClickCapture={playback.onClick} onDoubleClickCapture={playback.onDoubleClick} onKeyDownCapture={playback.onKeyDown} className={`design-canvas${hand ? " hand-tool" : placement.tool ? " placement-tool" : ""}`} style={{ "--design-canvas-background": document.canvasBackgroundGradient ? gradientCss(document.canvasBackgroundGradient) : document.canvasBackground ?? DEFAULT_DESIGN_CANVAS_BACKGROUND } as CSSProperties} role="region" aria-label="Design canvas" tabIndex={0} onContextMenu={event => {
        if ((event.target as HTMLElement).closest("input,textarea,[contenteditable=true]")) return;
        event.preventDefault(); gestures.cancel(); placement.cancel();
        let id = (event.target as HTMLElement).closest<HTMLElement>("[data-design-node]")?.dataset.designNode;
        if (id) {
          const item = locateNode(document.nodes, id);
          const lockedAncestor = item?.ancestors.find(ancestor => ancestor.locked);
          if (lockedAncestor) id = lockedAncestor.id;
          else id = canvasSelectionTarget(document, id, selected, event.metaKey || event.ctrlKey);
        }
        if (id && !selected.includes(id)) viewport.select([id]); else if (!id) viewport.select([]);
        setContextMenu({x:event.clientX,y:event.clientY});
      }} onPointerDown={event => { if (playback.onPointerDown(event)) return; if (gestures.space.current || event.button === 1 || !placement.onPointerDown(event)) gestures.onPointerDown(event); }} onPointerMove={event => { if (playback.onPointerMove(event)) return; if (gestures.space.current || event.buttons === 4 || !placement.onPointerMove(event)) gestures.onPointerMove(event); }} onPointerUp={event => { if (playback.onPointerUp(event)) return; if (!placement.onPointerUp(event)) gestures.onPointerUp(event); }} onPointerLeave={placement.clearPreview} onPointerCancel={event => { playback.cancelPointer(); placement.cancel(); gestures.onPointerCancel(event); }} onLostPointerCapture={gestures.onPointerCancel}>
        <div className="design-world" style={{ transform: `translate(${viewport.view.x}px, ${viewport.view.y}px) scale(${viewport.view.zoom})`, "--design-inverse-zoom": 1 / viewport.view.zoom } as CSSProperties}>{document.nodes.map(node => <DesignLayer key={node.id} node={node} parent={null} editText={placement.editText} selected={selected} preview={gestures.preview} onSelect={gestures.select} onApply={onApply} />)}{draft && <div inert style={{ pointerEvents: "none" }}><DesignPlacementPreview node={draft.node} placement={false} /></div>}{placement.preview && <DesignPlacementPreview node={placement.preview} />}</div>
        <DesignSelectionSize canvas={viewport.canvas} node={single ?? undefined} revision={document.revision} preview={gestures.preview} zoom={viewport.view.zoom} x={viewport.view.x} y={viewport.view.y} />
        {!hasLayers && !draft && <div className="design-empty"><h2>Start with a frame</h2><p>Add a desktop or mobile frame, then insert shapes and text.</p></div>}
      </div><div className="design-canvas-footer">
          {draft ? <span role="status">Design AI · Live preview · {draft.layers} {draft.layers === 1 ? "layer" : "layers"}</span> : gestures.modelStatus ? <span role="status">{gestures.modelStatus}</span> : single?.model3d && !selectionLocked && !placement.tool && !playback.playing
            ? <div className="design-model-tools" ref={setModelTools} />
            : <span>{playback.playing ? "Click the button to control playback · Esc to reset" : placement.tool ? `Click or drag to place ${placement.tool.template?.name ?? placement.tool.preset ?? placement.tool.kind} · Esc to cancel` : selected.length ? `${selected.length} selected · Shift-click for multiple layers` : "Drag background to pan · Ctrl/⌘ + scroll to zoom"}</span>}
          <div role="group" aria-label="Canvas zoom"><button className="design-save-status" disabled={busy || !dirty} onClick={onSave}>{busy ? "Saving…" : dirty ? "Save design" : draft ? "Preview" : "Saved"}</button><button aria-label="Zoom out" onClick={() => viewport.zoom(1 / 1.2)}><Minus /></button><span>{Math.round(viewport.view.zoom * 100)}%</span><button aria-label="Zoom in" onClick={() => viewport.zoom(1.2)}><Plus /></button><button aria-label="Fit to view" title="Fit to view (0)" onClick={viewport.fit}><Maximize /></button></div></div></div>
      {inspector && <aside className="design-inspector" aria-label="Design inspector"><DesignInspector collapseControl={<button aria-label="Hide design inspector" aria-expanded={true} onClick={() => setInspector(false)}><PanelRightClose /></button>} workspace={workspace} canvas={viewport.canvas} zoom={viewport.view.zoom} document={document} selected={selected} onApply={onApply} />{diagnostics.length > 0 && <div role="status"><h3>Design issues</h3><ul>{diagnostics.map((message, index) => <li key={index}>{message}</li>)}</ul></div>}</aside>}
    </div>
  </div></DesignFontContext></DesignModelContext>;
}
