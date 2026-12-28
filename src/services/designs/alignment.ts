import type { DesignDocument, DesignNode } from "./model.ts";
import { isGroupNode, locateNode } from "./tree.ts";

// Background shapes can visually contain content without owning it in the layer tree.
export function alignmentContainer(document: DesignDocument, id: string): DesignNode["bounds"] | null {
  const item = locateNode(document.nodes, id);
  if (!item) return null;
  const bounds = item.node.bounds;
  const candidates = item.siblings.slice(0, item.siblings.indexOf(item.node)).filter(node => {
    if (node.hidden || isGroupNode(node) || !["rectangle", "ellipse", "frame"].includes(node.kind)) return false;
    const b = node.bounds;
    return b.x <= bounds.x && b.y <= bounds.y && b.x + b.width >= bounds.x + bounds.width && b.y + b.height >= bounds.y + bounds.height;
  });
  candidates.sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height);
  if (candidates.length) return candidates[0].bounds;
  return item.parent ? { x: 0, y: 0, width: item.parent.bounds.width, height: item.parent.bounds.height } : null;
}
