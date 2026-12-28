import type { DesignNode } from "../model.ts";

// Authored Build designs. These ordinary layers are shared by previews and insertion.
const palette = { transparent: "#00000000", silver: "#e7e7e9", ink: "#191919", graphite: "#272727", edge: "#454545", white: "#eeeeee", muted: "#a3a3a3", danger: "#f2a29d", dangerSurface: "#2a1c1c", dangerEdge: "#573030", blue: "#2558f4", blueHighlight: "#3265ff", blueEdge: "#4775ff", blueText: "#ffffff", blueMuted: "#e0eaff" };
function layer(id: string, name: string, width: number, height: number, fill = palette.transparent): DesignNode {
  return { id, name, kind: "frame", children: [], bounds: { x: 0, y: 0, width, height }, layout: { mode: "free", gap: 0, padding: 0, width: "fixed", height: "fixed" }, style: { fill, opacity: 1, radius: 0 }, hidden: false, locked: false };
}
function label(id: string, text: string, width: number, color = palette.white, size = 14): DesignNode {
  return { ...layer(id, text, width, 20, color), kind: "text", text, typography: { fontFamily: "Arial, sans-serif", fontSize: size, fontWeight: 500, lineHeight: 1.4, align: "center", verticalAlign: "center", wrap: "nowrap" } };
}
function icon(id: string, name: Exclude<NonNullable<DesignNode["icon"]>["name"], "custom">, color = palette.white, size = 14): DesignNode {
  return { ...layer(id, name, size, size, color), kind: "icon", icon: { name, strokeWidth: 1.5 } };
}
function button(id: string, name: string, width: number, children: DesignNode[], fill: string, stroke?: string): DesignNode {
  const node = layer(id, name, width, 42, fill);
  node.semantics = { tag: "button", slot: "button" };
  node.layout = { ...node.layout, mode: "horizontal", gap: 10, padding: 0, paddingSides: { top: 0, right: 16, bottom: 0, left: 16 }, align: "center", justify: "center" };
  node.style = { ...node.style, radius: 7, ...(stroke ? { stroke, strokeWidth: 1 } : {}) };
  node.children = children;
  return node;
}
const metallic = button("soft-metallic", "Soft metallic", 134, [label("metallic-label", "Get started", 73, palette.ink), icon("metallic-arrow", "arrow-right", palette.ink)], palette.silver, "#ffffff");
metallic.style.shadows = [{ x: 0, y: 0, blur: 0, spread: 4, color: "#ffffff0a" }, { x: 0, y: 3, blur: 8, spread: 0, color: "#00000035" }];
const shortcut = layer("graphite-shortcut", "Keyboard shortcut", 33, 21);
shortcut.style = { ...shortcut.style, radius: 3, stroke: palette.edge, strokeWidth: 1 };
shortcut.layout = { ...shortcut.layout, mode: "horizontal", gap: 2, align: "center", justify: "center" };
shortcut.children = [icon("shortcut-command", "command", palette.muted, 10), label("shortcut-label", "N", 8, palette.muted, 11)];
const graphite = button("graphite-action", "Graphite action", 190, [icon("graphite-plus", "plus", palette.muted), label("graphite-label", "New project", 81), shortcut], palette.graphite, palette.edge);
graphite.style.shadows = [{ x: 0, y: 3, blur: 6, spread: 0, color: "#00000050" }];
const outline = button("refined-outline", "Refined outline", 154, [icon("export-icon", "download"), label("export-label", "Export design", 91)], palette.ink, "#d2d2d2");
outline.style.strokeWidth = 2;
outline.style.radius = 9;
const inline = button("inline-motion", "Inline motion", 184, [label("inline-label", "Explore the platform", 134), icon("inline-arrow", "arrow-right")], palette.transparent);
inline.layout.paddingSides = { top: 0, right: 0, bottom: 0, left: 0 };
const split = button("split-action", "Split action", 142, [], palette.graphite, palette.edge);
split.layout.gap = 0; split.layout.paddingSides = { top: 0, right: 0, bottom: 0, left: 0 };
const deploy = button("deploy-action", "Deploy action", 104, [icon("deploy-icon", "play"), label("deploy-label", "Deploy", 46)], palette.transparent);
deploy.bounds.height = 40; deploy.layout.paddingSides = { top: 0, right: 12, bottom: 0, left: 12 };
const divider = { ...layer("split-divider", "Divider", 1, 40, palette.edge), kind: "rectangle" as const };
const more = button("deploy-options", "More deployment options", 35, [icon("deploy-chevron", "chevron-down")], palette.transparent);
more.bounds.height = 40; more.layout.paddingSides = { top: 0, right: 0, bottom: 0, left: 0 };
split.children = [deploy, divider, more]; split.style.shadows = [{ x: 0, y: 3, blur: 6, spread: 0, color: "#00000050" }];
const trash = icon("delete-icon", "trash-2", palette.danger);
const destructive = button("subtle-destructive", "Subtle destructive", 152, [trash, label("delete-label", "Delete project", 94, palette.danger)], palette.dangerSurface, palette.dangerEdge);
const lightPalette = { black: "#000000", onBlack: "#ffffff", blackBorder: "#303030", surface: "#ffffff", border: "#d4d4d8", text: "#27272a", divider: "#e4e4e7", redSurface: "#fff1f2", redText: "#9f1239", redBorder: "#fecdd3" };
function lightButton(original: DesignNode): DesignNode {
  const node = structuredClone(original);
  node.appearanceMode = "light";
  const blackAction = node.id === "soft-metallic" || node.id === "split-action";
  const blueAction = node.id === "graphite-action";
  function recolor(layer: DesignNode) {
    if (layer.kind === "text" || layer.kind === "icon") layer.style.fill = blackAction ? lightPalette.onBlack : blueAction ? (layer.id === "graphite-label" ? palette.blueText : palette.blueMuted) : node.id === "subtle-destructive" ? lightPalette.redText : lightPalette.text;
    layer.children.forEach(recolor);
  }
  recolor(node);
  delete node.style.shadows;
  if (blackAction) {
    node.style.fill = lightPalette.black;
    node.style.stroke = lightPalette.blackBorder;
    node.style.strokeWidth = 1;
    const divider = node.children.find(child => child.id === "split-divider");
    if (divider) divider.style.fill = lightPalette.blackBorder;
  } else if (node.id === "refined-outline") {
    node.style.fill = lightPalette.surface;
    node.style.stroke = lightPalette.border;
    node.style.strokeWidth = 1;
    const divider = node.children.find(child => child.id === "split-divider");
    if (divider) divider.style.fill = lightPalette.divider;
  } else if (node.id === "subtle-destructive") {
    node.style.fill = lightPalette.redSurface;
    node.style.stroke = lightPalette.redBorder;
  }
  if (["soft-metallic", "graphite-action", "split-action"].includes(node.id)) node.style.shadows = [{ x: 0, y: 1, blur: 2, spread: 0, color: "#00000010" }];
  if (blueAction) {
    node.style.fill = palette.blue;
    node.style.fillGradient = { angle: 180, start: palette.blueHighlight, end: palette.blue };
    node.style.stroke = palette.blueEdge;
    node.style.shadows = [{ x: 0, y: 2, blur: 8, spread: 0, color: "#2558f424" }];
    const shortcut = node.children.find(child => child.id === "graphite-shortcut")!;
    shortcut.style.stroke = "#ffffff40";
    shortcut.style.fill = "#163d9e30";
  }
  return node;
}
export const buttonDesigns = [metallic, graphite, outline, inline, split, destructive].map(node => ({ id: node.id, name: node.name, node, lightNode: lightButton(node) }));
