import { remapTimeline } from "./timeline.ts";
import { parseDesign, flattenNodes, type DesignDocument } from "./model.ts";
import { selectedRoots } from "./tree.ts";
const prefix = "oneminute-design-layers:";
export function copyDesignLayers(document: DesignDocument, selected: string[]) {
  const nodes = selectedRoots(document, selected).map(item => structuredClone(item.node));
  if (!nodes.length) return null;
  // Clipboard fragments contain only the selected trees, not unrelated project content.
  return prefix + JSON.stringify({ ...document, nodes, components: [], assets: [], prototype: {entryScreenId:null,interactions:[]} });
}
export function readDesignLayers(text: string) {
  if (!text.startsWith(prefix) || text.length > 8 * 1024 * 1024) return null;
  try {
    const fragment = parseDesign(JSON.parse(text.slice(prefix.length)));
    const nodes = flattenNodes(fragment.nodes), idMap = Object.fromEntries(nodes.map(node => [node.id, crypto.randomUUID()]));
    for (const node of nodes) { node.id = idMap[node.id]; delete node.componentId; remapTimeline(node.timeline, idMap); }
    for (const node of fragment.nodes) { node.bounds.x += 24; node.bounds.y += 24; }
    return fragment.nodes;
  } catch { return null; }
}
