import { remapTimeline } from "./timeline.ts";
import { scaleDesignContents } from "./scaling.ts";
import { alignmentContainer } from "./alignment.ts";
import type { DesignDocument, DesignNode } from "./model.ts";
import { createNode, isGroupNode, locateNode, requireEditable, selectedRoots, textLayerName } from "./tree.ts";
export type NodePatch = { model3d?: DesignNode["model3d"]; timeline?: DesignNode["timeline"] | null; kind?: "rectangle" | "ellipse" | "text" | "image" | "icon"; image?: DesignNode["image"]; device?: DesignNode["device"] | null; code?: DesignNode["code"]; icon?: DesignNode["icon"]; bindings?: DesignNode["bindings"]; semantics?: DesignNode["semantics"]; grid?: DesignNode["grid"] | null; name?: string; text?: string; hidden?: boolean; locked?: boolean; bounds?: Partial<DesignNode["bounds"]>; layout?: Partial<DesignNode["layout"]>; style?: Partial<DesignNode["style"]>; typography?: Partial<NonNullable<DesignNode["typography"]>> };
export type DesignEditOperation =
  | { type: "paste"; nodes: DesignNode[]; parentId: string | null; index?: number }
  | { type: "insert"; id: string; kind: Exclude<DesignNode["kind"], "image" | "icon">; parentId: string | null; x?: number; y?: number }
  | { type: "patch"; ids: string[]; patch: NodePatch; historyGroup?: string }
  | { type: "transform"; items: { id: string; bounds: DesignNode["bounds"]; fontSize?: number; contentsScale?: number }[] }
  | { type: "move"; ids: string[]; dx: number; dy: number }
  | { type: "delete"; ids: string[] }
  | { type: "duplicate"; ids: string[]; idMap: Record<string, string> }
  | { type: "reorder"; id: string; direction: "forward" | "backward" }
  | { type: "reparent"; ids: string[]; parentId: string | null }
  | { type: "group"; ids: string[]; id: string }
  | { type: "ungroup"; id: string }
  | { type: "align"; ids: string[]; axis: "x" | "y"; edge: "start" | "center" | "end" }
  | { type: "distribute"; ids: string[]; axis: "x" | "y" };
function location(document: DesignDocument, id: string) { const found = locateNode(document.nodes, id); if (!found) throw new Error("Layer not found"); return found; }
function freeParent(parent: DesignNode | null) { if (parent && parent.layout.mode !== "free") throw new Error("Auto layout controls positions. Reorder layers or change layout to Free."); }
function sameParent(document: DesignDocument, ids: string[]) {
  const roots = selectedRoots(document, ids);
  if (!roots.length) throw new Error("Select layers first");
  if (roots.some(item => item.parent !== roots[0].parent)) throw new Error("Select layers in the same frame");
  roots.forEach(item => requireEditable(item));
  if (roots.some(item => item.node.layout.width !== "fixed" || item.node.layout.height !== "fixed")) throw new Error("Use fixed sizing for grouping, alignment and distribution");
  freeParent(roots[0].parent); return roots;
}
function origin(document: DesignDocument, id: string | null) {
  if (!id) return { x: 0, y: 0 };
  const item = location(document, id);
  if ([...item.ancestors, item.node].some(node => node.layout.mode !== "free")) throw new Error("Move between free-layout frames before changing auto layout");
  return [...item.ancestors, item.node].reduce((point, node) => ({ x: point.x + node.bounds.x, y: point.y + node.bounds.y }), { x: 0, y: 0 });
}
export function editDesign(document: DesignDocument, operation: DesignEditOperation) {
  switch (operation.type) {
    case "paste": {
      const parent = operation.parentId ? location(document, operation.parentId) : null;
      if (parent) { requireEditable(parent); if (parent.node.kind !== "frame") throw new Error("Only frames contain pasted layers"); }
      const copies = structuredClone(operation.nodes);
      for (const copy of copies) {
        if (copy.layout.width === "fill" && (!parent || parent.node.layout.mode === "free")) copy.layout.width = "fixed";
        if (copy.layout.height === "fill" && (!parent || parent.node.layout.mode === "free")) copy.layout.height = "fixed";
      }
      const siblings = parent?.node.children ?? document.nodes;
      const index = operation.index ?? siblings.length;
      if (!Number.isInteger(index) || index < 0 || index > siblings.length) throw new Error("Invalid insertion index");
      siblings.splice(index, 0, ...copies);
      if (!document.prototype.entryScreenId && !parent) document.prototype.entryScreenId = copies.find(node => node.kind === "frame")?.id ?? null;
      break;
    }
    case "insert": {
      if (!["frame", "rectangle", "ellipse", "text"].includes(operation.kind)) throw new Error("Unsupported insertion kind");
      const parent = operation.parentId ? location(document, operation.parentId) : null;
      if (parent) { requireEditable(parent); if (parent.node.kind !== "frame") throw new Error("Only frames contain layers"); }
      const node = createNode(operation.id, operation.kind);
      node.bounds.x = operation.x ?? 40; node.bounds.y = operation.y ?? 40;
      (parent?.node.children ?? document.nodes).push(node); break;
    }
    case "patch": {
      for (const id of new Set(operation.ids)) {
        const item = location(document, id), patch = operation.patch;
        const unlocking = Object.keys(patch).length === 1 && patch.locked === false;
        if (!unlocking || item.ancestors.some(node => node.locked)) requireEditable(item);
        if (patch.kind !== undefined && patch.kind !== item.node.kind) {
          if (item.node.kind === "frame" || !["rectangle", "ellipse", "text", "image", "icon"].includes(patch.kind)) throw new Error("Only leaf layers can change kind.");
          delete item.node.text; delete item.node.typography; delete item.node.icon; delete item.node.image; delete item.node.assetId; delete item.node.code; delete item.node.model3d;
          item.node.kind = patch.kind;
          if (patch.kind === "text") Object.assign(item.node, { text: "", typography: createNode(id, "text").typography });
        }
        if (patch.kind === "image" && !patch.image && !item.node.image) throw new Error("Image layers require an image link or imported image.");
        if (patch.image !== undefined) item.node.image = structuredClone(patch.image);
        if (patch.name !== undefined) {
          if (isGroupNode(item.node)) item.node.isGroup = true;
          item.node.name = patch.name.trim();
        }
        if (patch.text !== undefined) {
          if (item.node.kind !== "text") throw new Error("Only text layers contain editable text");
          if (patch.name === undefined && (item.node.name === "Text" || item.node.name === textLayerName(item.node.text ?? ""))) item.node.name = textLayerName(patch.text);
          item.node.text = patch.text;
        }
        if (patch.grid === null) delete item.node.grid;
        else if (patch.grid !== undefined) item.node.grid = { ...patch.grid };
        if (patch.device === null) delete item.node.device;
        else if (patch.device !== undefined) item.node.device = patch.device;
        if (patch.hidden !== undefined) item.node.hidden = patch.hidden;
        if (patch.locked !== undefined) item.node.locked = patch.locked;
        if (patch.bounds) { if (patch.bounds.x !== undefined || patch.bounds.y !== undefined) freeParent(item.parent); Object.assign(item.node.bounds, patch.bounds); }
        if (patch.layout) {
          if (patch.layout.padding !== undefined && patch.layout.paddingSides === undefined) delete item.node.layout.paddingSides;
          Object.assign(item.node.layout, patch.layout);
        }
        // Editing a concrete value deliberately detaches its semantic binding.
        if (item.node.bindings) {
          for (const key of ["fill", "stroke", "radius"] as const) if (patch.style?.[key] !== undefined) delete item.node.bindings[key];
          for (const key of ["fontFamily", "fontSize", "fontWeight", "lineHeight"] as const) if (patch.typography?.[key] !== undefined) delete item.node.bindings[key];
        }
        if (patch.bindings !== undefined) item.node.bindings = structuredClone(patch.bindings);
        if (patch.semantics !== undefined) item.node.semantics = { ...patch.semantics };
        if (patch.timeline === null) delete item.node.timeline;
        else if (patch.timeline !== undefined) item.node.timeline = structuredClone(patch.timeline);
        if (patch.code !== undefined) { delete item.node.model3d; item.node.code = structuredClone(patch.code); }
        if (patch.model3d !== undefined) { delete item.node.code; item.node.model3d = structuredClone(patch.model3d); }
        if (patch.icon) item.node.icon = { ...patch.icon };
        if (patch.style) Object.assign(item.node.style, patch.style);
        if (patch.typography) {
          if (item.node.kind !== "text") throw new Error("Typography is only available for text layers");
          item.node.typography = { fontSize: 24, fontFamily: "sans-serif", fontWeight: 400, lineHeight: 1.4, align: "left", ...item.node.typography, ...patch.typography };
        }
      }
      break;
    }
    case "transform": {
      for (const change of operation.items) {
        const item = location(document, change.id); requireEditable(item);
        if (change.bounds.x !== item.node.bounds.x || change.bounds.y !== item.node.bounds.y) freeParent(item.parent);
        if (change.contentsScale !== undefined) { requireEditable(item, true); scaleDesignContents(item.node, change.contentsScale); }
        if (change.fontSize !== undefined) {
          if (item.node.kind !== "text") throw new Error("Only text layers can scale typography");
          if (item.node.bindings) delete item.node.bindings.fontSize;
          item.node.typography = {fontFamily:"sans-serif",fontWeight:400,lineHeight:1.4,align:"left",...item.node.typography,fontSize:change.fontSize};
        }
        item.node.bounds = { ...change.bounds }; item.node.layout.width = "fixed"; item.node.layout.height = "fixed";
      }
      break;
    }
    case "move": {
      for (const item of selectedRoots(document, operation.ids)) { requireEditable(item); freeParent(item.parent); item.node.bounds.x += operation.dx; item.node.bounds.y += operation.dy; }
      break;
    }
    case "delete": {
      for (const item of selectedRoots(document, operation.ids)) { requireEditable(item, true); item.siblings.splice(item.siblings.indexOf(item.node), 1); }
      // Keep references as visible diagnostics; undo can restore their targets.
      break;
    }
    case "duplicate": {
      const roots = selectedRoots(document, operation.ids), copied = new Set<string>(), idMap = operation.idMap;
      function clone(node: DesignNode): DesignNode {
        const id = idMap[node.id]; if (!id) throw new Error("Missing duplicate ID mapping"); copied.add(node.id);
        const copy = { ...structuredClone(node), id, children: node.children.map(clone) };
        remapTimeline(copy.timeline, idMap);
        return copy;
      }
      for (const item of roots) {
        requireEditable(item, true); const copy = clone(item.node); copy.name = `${item.node.name.slice(0, 115)} copy`;
        if (!item.parent || item.parent.layout.mode === "free") { copy.bounds.x += 24; copy.bounds.y += 24; }
        item.siblings.splice(item.siblings.indexOf(item.node) + 1, 0, copy);
      }
      for (const interaction of [...document.prototype.interactions]) if (copied.has(interaction.sourceId)) {
        const id = operation.idMap[interaction.id]; if (!id) throw new Error("Missing interaction ID mapping");
        const action = structuredClone(interaction.action);
        if ("screenId" in action && copied.has(action.screenId)) action.screenId = operation.idMap[action.screenId];
        document.prototype.interactions.push({ ...interaction, id, sourceId: operation.idMap[interaction.sourceId], action });
      }
      break;
    }
    case "reorder": {
      if (!["forward", "backward"].includes(operation.direction)) throw new Error("Unsupported layer order");
      const item = location(document, operation.id); requireEditable(item);
      const index = item.siblings.indexOf(item.node), to = Math.max(0, Math.min(item.siblings.length - 1, index + (operation.direction === "forward" ? 1 : -1)));
      if (to !== index && item.siblings[to].locked) throw new Error("Unlock the adjacent layer before reordering");
      item.siblings.splice(index, 1); item.siblings.splice(to, 0, item.node); break;
    }
    case "reparent": {
      const roots = selectedRoots(document, operation.ids), target = operation.parentId ? location(document, operation.parentId) : null;
      if (target) { requireEditable(target); if (target.node.kind !== "frame") throw new Error("Only frames contain layers"); }
      const offset = origin(document, operation.parentId);
      for (const item of roots) {
        requireEditable(item, true); freeParent(item.parent);
        if (target && [target.node, ...target.ancestors].some(node => node.id === item.node.id)) throw new Error("A layer cannot contain itself");
        const previous = origin(document, item.parent?.id ?? null);
        item.node.bounds.x += previous.x - offset.x; item.node.bounds.y += previous.y - offset.y;
        item.siblings.splice(item.siblings.indexOf(item.node), 1); (target?.node.children ?? document.nodes).push(item.node);
      }
      break;
    }
    case "group": {
      const roots = selectedRoots(document, operation.ids);
      if (!roots.length) throw new Error("Select layers first");
      roots.forEach(item => requireEditable(item, true));
      if (roots.some(item => item.node.layout.width !== "fixed" || item.node.layout.height !== "fixed")) throw new Error("Use fixed sizing for grouping");
      // Keep existing groups intact and place the new group in the nearest shared container.
      const common = roots[0].ancestors.filter((ancestor, depth) => roots.every(item => item.ancestors[depth] === ancestor));
      const parent = common[common.length - 1] ?? null, siblings = parent?.children ?? document.nodes;
      freeParent(parent);
      const positioned = roots.map(item => {
        const path = [...item.ancestors.slice(common.length), item.node];
        const offset = path.slice(0, -1).reduce((point, ancestor) => {
          freeParent(ancestor);
          return { x: point.x + ancestor.bounds.x, y: point.y + ancestor.bounds.y };
        }, { x: 0, y: 0 });
        const order = path.map((node, depth) => (depth ? path[depth - 1].children : siblings).indexOf(node));
        return { ...item, x: offset.x + item.node.bounds.x, y: offset.y + item.node.bounds.y, order };
      }).sort((a, b) => {
        for (let i = 0; i < Math.min(a.order.length, b.order.length); i++) {
          if (a.order[i] !== b.order[i]) return a.order[i] - b.order[i];
        }
        return a.order.length - b.order.length;
      });
      const x = Math.min(...positioned.map(item => item.x)), y = Math.min(...positioned.map(item => item.y));
      const group = createNode(operation.id, "frame"); group.name = "Group"; group.isGroup = true; group.style.fill = "#00000000"; group.layout.padding = 0;
      group.bounds = { x, y, width: Math.max(...positioned.map(item => item.x + item.node.bounds.width)) - x, height: Math.max(...positioned.map(item => item.y + item.node.bounds.height)) - y };
      const index = positioned[0].order[0];
      group.children = positioned.map(item => item.node);
      for (const item of positioned) {
        item.node.bounds.x = item.x - x; item.node.bounds.y = item.y - y;
        item.siblings.splice(item.siblings.indexOf(item.node), 1);
      }
      siblings.splice(index, 0, group); break;
    }
    case "ungroup": {
      const item = location(document, operation.id); requireEditable(item, true); freeParent(item.parent);
      if (item.node.kind !== "frame" || item.node.layout.mode !== "free") throw new Error("Only free-layout frames can be ungrouped");
      for (const child of item.node.children) { child.bounds.x += item.node.bounds.x; child.bounds.y += item.node.bounds.y; }
      item.siblings.splice(item.siblings.indexOf(item.node), 1, ...item.node.children); break;
    }
    case "align": {
      if (!["x", "y"].includes(operation.axis) || !["start", "center", "end"].includes(operation.edge)) throw new Error("Unsupported alignment");
      const roots = sameParent(document, operation.ids), axis = operation.axis, size = axis === "x" ? "width" : "height";
      const container = roots.length === 1 ? alignmentContainer(document, roots[0].node.id) : null;
      const start = container ? container[axis] : Math.min(...roots.map(item => item.node.bounds[axis])), end = container ? container[axis] + container[size] : Math.max(...roots.map(item => item.node.bounds[axis] + item.node.bounds[size]));
      for (const { node } of roots) node.bounds[axis] = operation.edge === "start" ? start : operation.edge === "end" ? end - node.bounds[size] : (start + end - node.bounds[size]) / 2;
      break;
    }
    case "distribute": {
      if (!["x", "y"].includes(operation.axis)) throw new Error("Unsupported distribution axis");
      const roots = sameParent(document, operation.ids), axis = operation.axis, size = axis === "x" ? "width" : "height";
      if (roots.length < 3) throw new Error("Select at least three layers to distribute");
      roots.sort((a, b) => a.node.bounds[axis] - b.node.bounds[axis]);
      const first = roots[0].node, last = roots[roots.length - 1].node;
      const gap = (last.bounds[axis] + last.bounds[size] - first.bounds[axis] - roots.reduce((sum, item) => sum + item.node.bounds[size], 0)) / (roots.length - 1);
      let position = first.bounds[axis]; for (const { node } of roots) { node.bounds[axis] = position; position += node.bounds[size] + gap; } break;
    }
    default: throw new Error("Unsupported design operation");
  }
}
