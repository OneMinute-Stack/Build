import type { DesignNode } from "./model.ts";
/** Bindings carry authored light/dark fallbacks. Brand Kit mapping can be explicit;
 * imported semantic tokens must never silently acquire the editor's accent. */
export function resolveNodeAppearance(node: DesignNode, mode: "light" | "dark"): DesignNode {
  if (!node.bindings) return node;
  const style = { ...node.style };
  for (const key of ["fill", "stroke", "radius"] as const) {
    const binding = node.bindings[key];
    if (binding) Object.assign(style, { [key]: binding[mode] });
  }
  const typography = node.typography && { ...node.typography };
  if (typography) for (const key of ["fontFamily", "fontSize", "fontWeight", "lineHeight"] as const) {
    const binding = node.bindings[key];
    if (binding) Object.assign(typography, { [key]: binding[mode] });
  }
  return { ...node, style, typography };
}
/** Existing manually drawn frames may predate appearanceMode. Only an opaque,
 * unbound container surface establishes an inferred appearance context. */
export function nodeAppearanceMode(node: DesignNode, inherited: "light" | "dark"): "light" | "dark" {
  if (node.appearanceMode) return node.appearanceMode;
  if (node.kind !== "frame" || node.isGroup || node.bindings?.fill) return inherited;
  let color = node.style.fill.slice(1);
  if (color.length === 3) color = color.split("").map(char => char + char).join("");
  if (color.length === 8 && color.slice(6).toLowerCase() !== "ff") return inherited;
  const luminance = [0,2,4].reduce((sum, offset, i) => sum + parseInt(color.slice(offset, offset + 2), 16) * [0.2126, 0.7152, 0.0722][i], 0);
  return luminance < 140 ? "dark" : "light";
}
