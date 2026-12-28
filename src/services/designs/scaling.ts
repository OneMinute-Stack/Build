import type { DesignNode } from "./model.ts";

export function scalesComponentContents(node: DesignNode): boolean {
  return node.kind === "frame" && (!!node.semantics || !!node.componentId);
}

// Scale authored values, keeping flow layout and each layer independently editable.
export function scaleDesignContents(node: DesignNode, factor: number): void {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error("Invalid component scale");
  const dimension = (value: number) => Math.max(1, value * factor);
  const fontSize = (value: number) => Math.min(1000, dimension(value));
  function visit(layer: DesignNode, root: boolean) {
    if (!root) layer.bounds = { x: layer.bounds.x * factor, y: layer.bounds.y * factor, width: dimension(layer.bounds.width), height: dimension(layer.bounds.height) };
    layer.layout.gap *= factor;
    layer.layout.padding *= factor;
    if (layer.layout.paddingSides) for (const side of ["top", "right", "bottom", "left"] as const) layer.layout.paddingSides[side] *= factor;
    layer.style.radius *= factor;
    if (layer.style.strokeWidth !== undefined) layer.style.strokeWidth *= factor;
    if (layer.style.shadows) layer.style.shadows = layer.style.shadows.map(shadow => ({ ...shadow, x: shadow.x * factor, y: shadow.y * factor, blur: shadow.blur * factor, spread: shadow.spread * factor }));
    if (layer.typography) {
      layer.typography.fontSize = fontSize(layer.typography.fontSize);
      if (layer.typography.letterSpacing !== undefined) layer.typography.letterSpacing *= factor;
    }
    if (layer.bindings?.fontSize) for (const mode of ["light", "dark"] as const) layer.bindings.fontSize[mode] = fontSize(layer.bindings.fontSize[mode]);
    if (layer.bindings?.radius) for (const mode of ["light", "dark"] as const) layer.bindings.radius[mode] *= factor;
    // SVG icon strokes scale naturally with the icon's dimensions.
    layer.children.forEach(child => visit(child, false));
  }
  visit(node, true);
}
