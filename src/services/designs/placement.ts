import { instantiateDesignTree } from "./componentInsertion.ts";
import type { DesignNode } from "./model.ts";
import type { BrandVariable, Theme } from "../brandKit/variables.ts";
import { expandHex } from "../brandKit/color.ts";
import { createNode } from "./tree.ts";
import type { Viewport } from "./viewport.ts";
export type PlacementTool = { kind: "rectangle" | "ellipse" | "text" | "frame"; preset?: "desktop" | "mobile"; template?: DesignNode };
export type Point = { x: number; y: number };
export function canvasPoint(point: Point, origin: Point, view: Viewport): Point {
  return { x: (point.x - origin.x - view.x) / view.zoom, y: (point.y - origin.y - view.y) / view.zoom };
}
export function placementBounds(start: Point, end: Point, square = false): DesignNode["bounds"] {
  let dx = end.x - start.x, dy = end.y - start.y;
  if (square) { const size = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * size; dy = (dy < 0 ? -1 : 1) * size; }
  return { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), width: Math.max(1, Math.abs(dx)), height: Math.max(1, Math.abs(dy)) };
}
export function placementSize(tool: PlacementTool) {
  if (tool.template) return {width:tool.template.bounds.width,height:tool.template.bounds.height};
  return tool.preset === "desktop" ? { width: 1440, height: 900 } : tool.preset === "mobile" ? { width: 390, height: 844 } : tool.kind === "text" ? { width: 200, height: 40 } : { width: 160, height: 120 };
}
function darkColor(color: string) {
  const hex = expandHex(color);
  return [1, 3, 5].reduce((sum, index, i) => sum + parseInt(hex.slice(index, index + 2), 16) * [0.2126, 0.7152, 0.0722][i], 0) < 140;
}
export function placementAppearance(tool: PlacementTool, ancestors: DesignNode[], variables: BrandVariable[], fallback: { background: string; foreground: string; surface: string }) {
  const nearest = [...ancestors].reverse();
  const background = nearest.find(node => !/^#[\da-f]{6}00$/i.test(node.style.fill))?.style.fill ?? fallback.background;
  const onlyTheme = variables.length && variables.every(variable => !variable.themes.light) ? "dark" : variables.length && variables.every(variable => !variable.themes.dark) ? "light" : null;
  const theme: Theme = nearest.find(node => node.appearanceMode)?.appearanceMode ?? onlyTheme ?? (darkColor(background) ? "dark" : "light");
  const names = tool.kind === "text" ? ["text", "foreground", "primary"] : tool.kind === "frame" ? ["frame", "background", "surface"] : [tool.kind, "card", "surface", "primary"];
  const values = names.map(name => variables.find(variable => variable.name.toLowerCase() === name)?.themes[theme]).find(value => value?.background || value?.fontFamily);
  const fill = values?.background || (tool.kind === "text" ? (theme === "dark" ? fallback.foreground : "#202020") : tool.kind === "frame" ? background : (theme === "dark" ? fallback.surface : "#e5e5e5"));
  const typography = nearest.map(node => node.typography ?? node.children.find(child => child.kind === "text")?.typography).find(Boolean);
  const font = values?.fontFamily || variables.map(variable => variable.themes[theme]?.fontFamily).find(Boolean) || typography?.fontFamily || "sans-serif";
  return { theme, fill, radius: nearest[0]?.style.radius ?? 0, typography: { fontSize: 24, fontWeight: 400, lineHeight: 1.4, align: "left" as const, ...typography, fontFamily: font } };
}
export function createPlacedNode(id: string, tool: PlacementTool, bounds: DesignNode["bounds"], appearance: ReturnType<typeof placementAppearance>): DesignNode {
  if (tool.template) {
    const node = instantiateDesignTree(tool.template, id);
    node.bounds = { ...node.bounds, x: bounds.x, y: bounds.y };
    node.appearanceMode ??= appearance.theme;
    return node;
  }
  const node = createNode(id, tool.kind);
  node.bounds = bounds; node.style.fill = appearance.fill; node.style.radius = tool.kind === "ellipse" ? 0 : appearance.radius;
  if (tool.kind === "frame") { if (tool.preset === "mobile") node.device = "iphone"; node.layout.padding = 0; node.appearanceMode = appearance.theme; if (tool.preset) node.name = tool.preset === "desktop" ? "Desktop" : "Mobile"; }
  if (tool.kind === "text") node.typography = appearance.typography;
  return node;
}
