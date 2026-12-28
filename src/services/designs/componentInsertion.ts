import { remapTimeline } from "./timeline.ts";
import { flattenNodes } from "./model.ts";
import type { DesignNode } from "./model.ts";
/** Materialize an editable tree, keeping its local layout, values and bindings.
 * Instance IDs are regenerated, including descendants; registry identity is not
 * represented by a dangling document-local componentId. */
export function instantiateDesignTree(template: DesignNode, id: string): DesignNode {
  const root = structuredClone(template);
  let index = 0;
  const idMap: Record<string, string> = {};
  function visit(node: DesignNode) {
    const next = index === 0 ? id : `${id}-${index}`;
    idMap[node.id] = next; node.id = next;
    index++; delete node.componentId;
    node.children.forEach(visit);
  }
  visit(root);
  for (const node of flattenNodes([root])) remapTimeline(node.timeline, idMap);
  return root;
}
