import type { PlacementTool } from "../services/designs/placement";
import { copyDesignLayers, readDesignLayers } from "../services/designs/clipboard";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { clipboardImageNode, readCanvasClipboard } from "../services/designs/clipboardImages";
import type { DesignDocument, DesignNode, DesignOperation } from "../services/designs/model";
import { flattenNodes } from "../services/designs/model";
import { locateNode, selectedRoots } from "../services/designs/tree";
export function useDesignActions(document: DesignDocument, selected: string[], select: (ids: string[]) => void, apply: (operation: DesignOperation) => boolean, undo: () => void, redo: () => void, beginPlacement: (tool: PlacementTool) => void, pasteArea: () => { x: number; y: number; width: number; height: number }) {
  const [clipboardError, setClipboardError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; pending.current?.abort(); }, [document.id]);
  function pasteText(text: string) {
    const nodes = readDesignLayers(text);
    if (!nodes?.length) return false;
    const location = selected.length === 1 ? locateNode(document.nodes, selected[0]) : undefined;
    const parent = location?.node.kind === "frame" ? location.node : location?.parent;
    if (apply({type:"paste", nodes, parentId:parent?.id ?? null})) select(nodes.map(node => node.id));
    return true;
  }
  async function copyToClipboard() {
    const text = copyDesignLayers(document,selected); if (!text) return;
    try { if (isTauri()) await invoke("plugin:clipboard-manager|write_text", { text }); else await navigator.clipboard.writeText(text); setClipboardError(""); }
    catch { setClipboardError("Clipboard access unavailable. Use ⌘C / Ctrl+C on the canvas."); }
  }
  async function pasteFromClipboard() {
    const started = generation.current;
    try {
      const { text, images } = await readCanvasClipboard();
      if (started !== generation.current) return;
      if (pasteText(text)) { setClipboardError(""); return; }
      if (images.length) await pasteImages(images);
      else setClipboardError("Copy an image or design layer, then paste it here.");
    } catch { if (started === generation.current) setClipboardError("Couldn’t read the clipboard. Copy the image again and retry."); }
  }
  async function pasteImages(images: Blob[]) {
    pending.current?.abort();
    const request = new AbortController(); pending.current = request;
    setClipboardError("");
    try {
      const location = selected.length === 1 ? locateNode(document.nodes, selected[0]) : undefined;
      const parent = location?.node.kind === "frame" ? location.node : location?.parent;
      const area = parent ? { x: 0, y: 0, width: parent.bounds.width, height: parent.bounds.height } : pasteArea();
      const nodes: DesignNode[] = [];
      for (const image of images) {
        const node = await clipboardImageNode(image, request.signal);
        const scale = Math.min(1, area.width / node.bounds.width, area.height / node.bounds.height);
        node.bounds.width *= scale; node.bounds.height *= scale;
        node.bounds.x = area.x + (area.width - node.bounds.width) / 2 + nodes.length * 24;
        node.bounds.y = area.y + (area.height - node.bounds.height) / 2 + nodes.length * 24;
        nodes.push(node);
      }
      request.signal.throwIfAborted();
      if (apply({ type: "paste", nodes, parentId: parent?.id ?? null })) select(nodes.map(node => node.id));
    } catch (error) { if (!request.signal.aborted) setClipboardError(error instanceof Error ? error.message : "Couldn’t paste the image."); }
    finally { if (pending.current === request) pending.current = null; }
  }
  function copy(event: ClipboardEvent) {
    if ((event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
    const text = copyDesignLayers(document, selected);
    if (!text) return;
    event.preventDefault(); event.stopPropagation(); event.clipboardData.setData("text/plain", text);
  }
  function paste(event: ClipboardEvent) {
    if ((event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return;
    if (pasteText(event.clipboardData.getData("text/plain"))) {event.preventDefault();event.stopPropagation();setClipboardError("");return;}
    const images = Array.from(event.clipboardData.items).filter(item => item.kind === "file" && /^image\/(png|jpeg|webp|gif)$/.test(item.type)).map(item => item.getAsFile()).filter((file): file is File => !!file);
    if (images.length) { event.preventDefault(); event.stopPropagation(); void pasteImages(images); }
  }

  function insert(kind: Exclude<DesignNode["kind"], "image" | "icon">) { beginPlacement({ kind }); }
  function insertComponent(template: DesignNode) { beginPlacement({ kind: "frame", template }); }
  function addFrame(preset: "desktop" | "mobile") { beginPlacement({ kind: "frame", preset }); }
  function duplicate() {
    if (!selected.length) return;
    const roots = selectedRoots(document, selected), nodes = roots.flatMap(item => flattenNodes([item.node]));
    const ids = new Set(nodes.map(node => node.id));
    const idMap = Object.fromEntries([...ids, ...document.prototype.interactions.filter(interaction => ids.has(interaction.sourceId)).map(interaction => interaction.id)].map(id => [id, crypto.randomUUID()]));
    if (apply({ type: "duplicate", ids: selected, idMap })) select(roots.map(item => idMap[item.node.id]));
  }
  function remove() { if (selected.length && apply({ type: "delete", ids: selected })) select([]); }
  function group() { const id = crypto.randomUUID(); if (selected.length && apply({ type: "group", ids: selected, id })) select([id]); }
  function ungroup() {
    if (selected.length !== 1) return;
    const node = locateNode(document.nodes, selected[0])?.node;
    if (node && apply({ type: "ungroup", id: node.id })) select(node.children.map(child => child.id));
  }
  function keydown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || (event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) return false;
    const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    const key = event.key.toLowerCase();
    let action: (() => void) | undefined;
    if (modifier && !event.altKey) {
      if (key === "v" && isTauri()) action = () => { void pasteFromClipboard(); };
      else if (key === "z") action = event.shiftKey ? redo : undo;
      else if (key === "y") action = redo;
      else if (key === "d") action = duplicate;
      else if (key === "g") action = event.shiftKey ? ungroup : group;
      else if (key === "a") action = () => select(document.nodes.filter(node => !node.hidden && !node.locked).map(node => node.id));
    } else if (!modifier && !event.altKey) {
      if (key === "delete" || key === "backspace") action = remove;
      else if (["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key) && selected.length) action = () => { const amount = event.shiftKey ? 10 : 1; apply({ type: "move", ids: selected, dx: key === "arrowleft" ? -amount : key === "arrowright" ? amount : 0, dy: key === "arrowup" ? -amount : key === "arrowdown" ? amount : 0 }); };
      else if (key === "r") action = () => insert("rectangle");
      else if (key === "o") action = () => insert("ellipse");
      else if (key === "t") action = () => insert("text");
      else if (key === "f") action = () => insert("frame");
    }
    if (!action) return false;
    event.preventDefault(); event.stopPropagation(); action(); return true;
  }
  return { clipboardError, copyToClipboard, pasteFromClipboard, copy, paste, insert, insertComponent, addFrame, duplicate, remove, group, ungroup, keydown };
}
