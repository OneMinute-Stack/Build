import type { DesignDocument, DesignNode } from "./model.ts";
export type NodeLocation = { node: DesignNode; parent: DesignNode | null; siblings: DesignNode[]; ancestors: DesignNode[] };
export function locateNode(nodes: DesignNode[], id: string, parent: DesignNode | null = null, ancestors: DesignNode[] = []): NodeLocation | undefined {
  for (const node of nodes) {
    if (node.id === id) return { node, parent, siblings: nodes, ancestors };
    const child = locateNode(node.children, id, node, [...ancestors, node]);
    if (child) return child;
  }
}
export function selectedRoots(document: DesignDocument, ids: string[]): NodeLocation[] {
  const selected = new Set(ids);
  return [...selected].map(id => {
    const location = locateNode(document.nodes, id);
    if (!location) throw new Error("Layer not found");
    return location;
  }).filter(location => !location.ancestors.some(node => selected.has(node.id)));
}
export function isLocked(location: NodeLocation) { return location.node.locked || location.ancestors.some(node => node.locked); }
export function requireEditable(location: NodeLocation, includeChildren = false) {
  if (isLocked(location) || (includeChildren && hasLockedChild(location.node))) throw new Error("Unlock the layer and its contents before editing");
}
function hasLockedChild(node: DesignNode): boolean { return node.children.some(child => child.locked || hasLockedChild(child)); }
export function createNode(id: string, kind: DesignNode["kind"]): DesignNode {
  return { id, kind, name: kind[0].toUpperCase() + kind.slice(1), children: [], bounds: { x: 40, y: 40, width: kind === "text" ? 200 : 160, height: kind === "text" ? 40 : 120 }, layout: { mode: "free", width: "fixed", height: "fixed", gap: 16, padding: 16 }, style: { fill: kind === "text" ? "#202020" : "#d9d9d9", opacity: 1, radius: 0 }, hidden: false, locked: false, ...(kind === "text" ? { text: "Text", typography: { fontSize: 24, fontFamily: "sans-serif", fontWeight: 400, lineHeight: 1.4, align: "left" as const } } : {}) };
}
export function layoutProblems(document: DesignDocument): string[] {
  const messages: string[] = [];
  function visit(node: DesignNode, parent: DesignNode | null) {
    for (const axis of ["width", "height"] as const) {
      if (node.layout[axis] === "fill" && (!parent || parent.layout.mode === "free")) messages.push(`${node.name}: fill ${axis} requires an auto-layout parent.`);
      if (node.layout[axis] === "fill" && parent?.layout[axis] === "hug") messages.push(`${node.name}: fill ${axis} cannot depend on a parent that hugs ${axis}.`);
      if (node.layout[axis] === "hug" && !(node.kind === "text" || (node.kind === "frame" && node.layout.mode !== "free"))) messages.push(`${node.name}: hug ${axis} requires text or an auto-layout frame.`);
    }
    node.children.forEach(child => visit(child, node));
  }
  document.nodes.forEach(node => visit(node, null));
  return messages;
}

export function isGroupNode(node: DesignNode) {
  return node.kind === "frame" && (node.isGroup || (node.name === "Group" && node.style.fill === "#00000000"));
}
// Model drags target the object itself, even inside a group.
export function canvasSelectionTarget(document: DesignDocument, id: string, selected: string[], direct = false): string {
  const item = locateNode(document.nodes, id);
  if (!item || direct || item.node.model3d) return id;
  const groups = item.ancestors.filter(isGroupNode);
  for (const group of groups) {
    const editingInside = selected.some(selectedId => locateNode(document.nodes, selectedId)?.ancestors.includes(group));
    if (!editingInside) return group.id;
  }
  return id;
}

export function textLayerName(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, 120) || "Text";
}
export function layerDisplayName(node: DesignNode) {
  return node.kind === "text" && node.name === "Text" ? textLayerName(node.text ?? "") : node.name;
}
