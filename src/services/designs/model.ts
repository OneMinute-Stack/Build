import { validateModelView, type ModelView } from "./modelView.ts";
import { validateGradient, type DesignGradient } from "./gradients.ts";
import { validateDesignFont, type DesignFont } from "./fontAssets.ts";
import { validateTimeline, type DesignTimeline } from "./timeline.ts";
import { validateCodeComponent, type CodeComponent } from "./creative/model.ts";
import { validateDesignIcon, type DesignIconData } from "./icons.ts";
import { validateDesignImage, type DesignImage } from "./images.ts";
import { editDesign, type DesignEditOperation } from "./operations.ts";
import { layoutProblems, locateNode, requireEditable } from "./tree.ts";
// Persisted contract: no DOM, renderer, framework or navigation-library types.
export const DEFAULT_DESIGN_CANVAS_BACKGROUND = "#232020";
export type DesignTarget = "web" | "ios" | "android";
export type ThemeBinding<T> = { token: string; darkToken?: string; light: T; dark: T };
export type DesignBindings = { fill?: ThemeBinding<string>; stroke?: ThemeBinding<string>; radius?: ThemeBinding<number>; fontFamily?: ThemeBinding<string>; fontSize?: ThemeBinding<number>; fontWeight?: ThemeBinding<number>; lineHeight?: ThemeBinding<number> };
export type DesignModel = ModelView & { id: string; poster: string };
export type DesignNode = {
  model3d?: DesignModel;
  id: string; name: string; kind: "frame" | "rectangle" | "ellipse" | "text" | "image" | "icon";
  code?: CodeComponent;
  timeline?: DesignTimeline;
  icon?: DesignIconData;
  image?: DesignImage;
  children: DesignNode[];
  isGroup?: boolean;
  device?: "iphone";
  bindings?: DesignBindings;
  semantics?: { tag: "button" | "span" | "div" | "section" | "p" | "h3"; slot?: string };
  appearanceMode?: "dark" | "light";
  grid?: { mode?: "grid" | "columns" | "rows"; count?: number; margin?: number; gutter?: number; size: number; visible: boolean; opacity: number };
  bounds: { x: number; y: number; width: number; height: number };
  layout: { mode: "free" | "horizontal" | "vertical"; gap: number; padding: number; paddingSides?: { top: number; right: number; bottom: number; left: number }; width: "fixed" | "fill" | "hug"; height: "fixed" | "fill" | "hug"; align?: "start" | "center" | "end"; justify?: "start" | "center" | "end" | "space-between" };
  style: { fillGradient?: DesignGradient; strokeGradient?: DesignGradient; fill: string; opacity: number; radius: number; stroke?: string; strokeWidth?: number; strokeOpacity?: number; clip?: boolean; strokePlacement?: "inset" | "border"; shadows?: { x: number; y: number; blur: number; spread: number; color: string }[] };
  typography?: { fontStyle?: "normal" | "italic"; wrap?: "wrap" | "nowrap"; letterSpacing?: number; verticalAlign?: "top" | "center" | "bottom"; fontSize: number; fontFamily: string; fontWeight: number; lineHeight: number; align: "left" | "center" | "right" };
  hidden: boolean; locked: boolean;
  text?: string; assetId?: string; componentId?: string;
};
export type DesignInteraction = {
  id: string; sourceId: string; trigger: "click" | "tap";
  action: { type: "navigate" | "open-overlay"; screenId: string } | { type: "back" | "close-overlay" };
  transition: "instant" | "fade";
};
// References identify design intent at a revision, not verified implementation.
export type DesignDocument = {
  version: 1; id: string; name: string; revision: number; target: DesignTarget;
  canvasBackground?: string; canvasBackgroundGradient?: DesignGradient;
  nodes: DesignNode[];
  fonts?: DesignFont[];
  assets: { id: string; path: string; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" }[];
  components: { id: string; name: string; nodeId: string }[];
  prototype: { entryScreenId: string | null; interactions: DesignInteraction[] };
};
export type DesignOperation = DesignEditOperation
  | { type: "import-font"; font: DesignFont }
  | { type: "rename"; name: string }
  | { type: "canvas-background"; color: string; gradient?: DesignGradient | null; historyGroup?: string }
  | { type: "add-frame"; id: string; preset: "desktop" | "mobile" }
  | { type: "resize-frame"; id: string; width: number; height: number };
const idPattern = /^[a-zA-Z0-9-]{1,64}$/;
function requireValue(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function record(value: unknown): asserts value is Record<string, unknown> { requireValue(value && typeof value === "object" && !Array.isArray(value), "Expected an object"); }
function list(value: unknown): asserts value is unknown[] { requireValue(Array.isArray(value), "Expected an array"); }
function name(value: unknown) { requireValue(typeof value === "string" && value.trim().length > 0 && value.length <= 120, "Names must contain 1–120 characters"); }
function id(value: unknown): asserts value is string { requireValue(typeof value === "string" && idPattern.test(value), "Invalid stable ID"); }
function number(value: unknown, min: number, max: number) { requireValue(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max, `Expected a number between ${min} and ${max}`); }
export function parseDesign(value: unknown): DesignDocument {
  record(value); requireValue(value.version === 1, "Unsupported design version"); id(value.id); name(value.name);
  number(value.revision, 0, Number.MAX_SAFE_INTEGER); requireValue(Number.isInteger(value.revision), "Invalid design revision");
  requireValue(["web", "ios", "android"].includes(String(value.target)), "Unsupported design target");
  if (value.canvasBackground !== undefined) requireValue(typeof value.canvasBackground === "string" && /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(value.canvasBackground), "Invalid canvas background color");
  if (value.canvasBackgroundGradient !== undefined) validateGradient(value.canvasBackgroundGradient);
  const ids = new Set<string>();
  function unique(value: unknown) { id(value); requireValue(!ids.has(value), `Duplicate ID: ${value}`); ids.add(value); }
  unique(value.id);
  let count = 0;
  function node(value: unknown, depth: number) {
    record(value); requireValue(depth <= 64 && ++count <= 10000, "Design exceeds nesting or layer limit");
    unique(value.id); name(value.name);
    requireValue(["frame", "rectangle", "ellipse", "text", "image", "icon"].includes(String(value.kind)), "Unsupported layer kind");
    if (value.kind === "icon") {
      validateDesignIcon(value.icon);
    } else requireValue(value.icon === undefined, "Only icon layers have icon properties");
    if (value.image !== undefined) {
      requireValue(value.kind === "image", "Only image layers have image properties");
      validateDesignImage(value.image);
    }
    if (value.timeline !== undefined) validateTimeline(value.timeline);
    if (value.model3d !== undefined) {
      const model = value.model3d;
      record(model);
      requireValue(value.kind === "rectangle" && value.code === undefined && Array.isArray(value.children) && !value.children.length, "Models require a rectangle leaf");
      requireValue(typeof model.id === "string" && /^[a-f0-9]{64}$/.test(model.id), "Invalid model ID");
      requireValue(typeof model.poster === "string" && model.poster.length <= 2_000_000 && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(model.poster), "Invalid model preview");
      validateModelView(model);
    }
    if (value.code !== undefined) {
      validateCodeComponent(value.code);
      requireValue(value.kind === "rectangle" && Array.isArray(value.children) && value.children.length === 0, "Code components are atomic rectangle layers");
    }
    record(value.bounds); number(value.bounds.x, -1000000, 1000000); number(value.bounds.y, -1000000, 1000000); number(value.bounds.width, 1, 100000); number(value.bounds.height, 1, 100000);
    record(value.layout); requireValue(["free", "horizontal", "vertical"].includes(String(value.layout.mode)), "Unsupported layout");
    for (const axis of ["width", "height"]) requireValue(["fixed", "fill", "hug"].includes(String(value.layout[axis])), "Unsupported sizing");
    if (value.layout.align !== undefined) requireValue(["start", "center", "end"].includes(String(value.layout.align)), "Unsupported alignment");
    if (value.layout.justify !== undefined) requireValue(["start", "center", "end", "space-between"].includes(String(value.layout.justify)), "Unsupported distribution");
    if (value.kind !== "frame") requireValue(value.layout.mode === "free", "Only frames support auto layout");
    number(value.layout.gap, 0, 100000); number(value.layout.padding, 0, 100000);
    if (value.layout.paddingSides !== undefined) { record(value.layout.paddingSides); for (const side of ["top", "right", "bottom", "left"]) number(value.layout.paddingSides[side], 0, 100000); }
    if (value.semantics !== undefined) {
      record(value.semantics); requireValue(["button", "span", "div", "section", "p", "h3"].includes(String(value.semantics.tag)), "Invalid semantic tag");
      if (value.semantics.slot !== undefined) name(value.semantics.slot);
    }
    if (value.bindings !== undefined) {
      record(value.bindings);
      for (const [key, binding] of Object.entries(value.bindings)) {
        requireValue(["fill", "stroke", "radius", "fontFamily", "fontSize", "fontWeight", "lineHeight"].includes(key), "Unsupported theme binding"); record(binding); name(binding.token); if (binding.darkToken !== undefined) name(binding.darkToken);
        for (const mode of ["light", "dark"]) {
          if (key === "radius") number(binding[mode], 0, 100000);
          else if (key === "fontSize") number(binding[mode], 1, 1000);
          else if (key === "fontWeight") number(binding[mode], 100, 900);
          else if (key === "lineHeight") number(binding[mode], 0.5, 5);
          else if (key === "fontFamily") requireValue(typeof binding[mode] === "string" && (binding[mode] as string).length > 0 && (binding[mode] as string).length <= 200, "Invalid font binding");
          else requireValue(typeof binding[mode] === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(binding[mode] as string), "Invalid color binding");
        }
      }
    }
    if (value.device !== undefined) requireValue(value.device === "iphone" && value.kind === "frame" && value.layout.mode === "free" && Number(value.bounds.width) >= 260 && Number(value.bounds.height) >= 500, "An iPhone device requires a free-layout phone frame of at least 260×500");
    if (value.isGroup !== undefined) requireValue(typeof value.isGroup === "boolean" && value.kind === "frame", "Invalid group marker");
    if (value.grid !== undefined) {
      record(value.grid);
      if(value.grid.mode !== undefined) requireValue(["grid","columns","rows"].includes(String(value.grid.mode)),"Invalid grid type");
      if(value.grid.count !== undefined) {number(value.grid.count,1,64); requireValue(Number.isInteger(value.grid.count),"Grid count must be an integer");}
      if(value.grid.margin !== undefined) number(value.grid.margin,0,1000);
      if(value.grid.gutter !== undefined) number(value.grid.gutter,0,1000);
      number(value.grid.size, 4, 1000); number(value.grid.opacity, 0.05, 1);
      requireValue(typeof value.grid.visible === "boolean", "Invalid grid visibility");
    }
    record(value.style);
    for (const paint of [value.style.fillGradient, value.style.strokeGradient]) if (paint !== undefined) validateGradient(paint);
    if (value.style.strokePlacement !== undefined) requireValue(["inset", "border"].includes(String(value.style.strokePlacement)), "Invalid stroke placement");
    if (value.style.shadows !== undefined) {
      list(value.style.shadows); requireValue(value.style.shadows.length <= 8, "Too many shadows");
      for (const shadow of value.style.shadows) { record(shadow); number(shadow.x, -1000, 1000); number(shadow.y, -1000, 1000); number(shadow.blur, 0, 1000); number(shadow.spread, -1000, 1000); requireValue(typeof shadow.color === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(shadow.color), "Invalid shadow color"); }
    }
 requireValue(typeof value.style.fill === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.style.fill), "Use a hex fill color");
    if (value.style.stroke !== undefined) requireValue(typeof value.style.stroke === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.style.stroke), "Use a hex stroke color");
    if (value.style.strokeOpacity !== undefined) number(value.style.strokeOpacity, 0, 1);
    if (value.style.strokeWidth !== undefined) number(value.style.strokeWidth, 0, 1000);
    if (value.style.clip !== undefined) requireValue(typeof value.style.clip === "boolean", "Invalid clipping");
    if (value.typography !== undefined) {
      record(value.typography);
      if (value.typography.fontStyle !== undefined) requireValue(["normal", "italic"].includes(String(value.typography.fontStyle)), "Font style must be normal or italic");
      if (value.typography.wrap !== undefined) requireValue(["wrap", "nowrap"].includes(String(value.typography.wrap)), "Invalid text wrapping: use wrap or nowrap.");
      if (value.typography.letterSpacing !== undefined) number(value.typography.letterSpacing, -100, 1000);
      if (value.typography.verticalAlign !== undefined) requireValue(["top", "center", "bottom"].includes(String(value.typography.verticalAlign)), "Invalid vertical text alignment: use top, center or bottom.");
      requireValue(value.kind === "text", "Only text layers have typography");
      number(value.typography.fontSize, 1, 1000); number(value.typography.fontWeight, 100, 900); number(value.typography.lineHeight, 0.5, 5);
      requireValue(typeof value.typography.fontFamily === "string" && value.typography.fontFamily.trim().length > 0 && value.typography.fontFamily.length <= 200, "Invalid font family");
      requireValue(["left", "center", "right"].includes(String(value.typography.align)), "Unsupported text alignment");
    }
    number(value.style.opacity, 0, 1); number(value.style.radius, 0, 100000);
    requireValue(typeof value.hidden === "boolean" && typeof value.locked === "boolean", "Invalid layer visibility or lock");
    if (value.text !== undefined) requireValue(typeof value.text === "string" && value.text.length <= 100000, "Invalid text");
    if (value.assetId !== undefined) id(value.assetId);
    if (value.appearanceMode !== undefined) requireValue(["dark", "light"].includes(String(value.appearanceMode)), "Invalid appearance mode");
    if (value.componentId !== undefined) id(value.componentId);
    list(value.children); requireValue(value.kind === "frame" || value.children.length === 0, "Only frames may contain layers");
    value.children.forEach(child => node(child, depth + 1));
  }
  if (value.fonts !== undefined) {
    list(value.fonts); requireValue(value.fonts.length <= 32, "Use at most 32 imported font faces per design");
    const faces = new Set<string>();
    for (const font of value.fonts) {
      validateDesignFont(font as DesignFont);
      const entry = font as DesignFont, key = `${entry.family.toLowerCase()}:${entry.weight}:${entry.style}`;
      requireValue(!faces.has(key), "Duplicate font face"); faces.add(key);
    }
  }
  list(value.nodes); value.nodes.forEach(child => node(child, 0));
  list(value.assets); for (const asset of value.assets) {
    record(asset); unique(asset.id);
    requireValue(typeof asset.path === "string" && /^assets\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(asset.path), "Assets must use local relative paths");
    requireValue(["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(String(asset.mediaType)), "Unsupported asset type");
  }
  list(value.components); for (const component of value.components) { record(component); unique(component.id); name(component.name); id(component.nodeId); }
  record(value.prototype);
  if (value.prototype.entryScreenId !== null) id(value.prototype.entryScreenId);
  list(value.prototype.interactions);
  for (const interaction of value.prototype.interactions) {
    record(interaction); unique(interaction.id); id(interaction.sourceId);
    requireValue(["click", "tap"].includes(String(interaction.trigger)), "Unsupported trigger");
    requireValue(["instant", "fade"].includes(String(interaction.transition)), "Unsupported transition");
    record(interaction.action);
    requireValue(["navigate", "open-overlay", "back", "close-overlay"].includes(String(interaction.action.type)), "Unsupported action");
    if (["navigate", "open-overlay"].includes(String(interaction.action.type))) id(interaction.action.screenId);
  }
  // Dangling references are diagnostics so one broken connection does not hide a design.
  return value as unknown as DesignDocument;
}
export function flattenNodes(nodes: DesignNode[]): DesignNode[] { return nodes.flatMap(node => [node, ...flattenNodes(node.children)]); }
export function designDiagnostics(document: DesignDocument): string[] {
  const nodes = flattenNodes(document.nodes), nodeIds = new Set(nodes.map(node => node.id));
  const screens = new Set(nodes.filter(node => node.kind === "frame").map(node => node.id));
  const messages: string[] = [];
  for (const interaction of document.prototype.interactions) {
    if (!nodeIds.has(interaction.sourceId)) messages.push(`Interaction ${interaction.id}: source layer is missing.`);
    if ("screenId" in interaction.action && !screens.has(interaction.action.screenId)) messages.push(`Interaction ${interaction.id}: destination screen is missing.`);
  }
  for (const component of document.components) if (!nodeIds.has(component.nodeId)) messages.push(`Component ${component.name}: source layer is missing.`);
  for (const node of nodes) {
    for (const track of node.timeline?.tracks ?? []) if (!nodeIds.has(track.targetId)) messages.push(`${node.name}: animation target ${track.targetId} is missing.`);
    if (node.assetId && !document.assets.some(asset => asset.id === node.assetId)) messages.push(`${node.name}: asset is missing.`);
    if (node.componentId && !document.components.some(component => component.id === node.componentId)) messages.push(`${node.name}: component is missing.`);
    if (node.kind === "image" && !node.image) messages.push(`${node.name}: import an image to replace the missing asset.`);
    if (node.componentId) messages.push(`${node.name}: component overrides are not available yet.`);
  }
  return [...messages, ...layoutProblems(document)];
}
export function createDesign(name: string, target: DesignTarget): DesignDocument {
  return parseDesign({ version: 1, id: crypto.randomUUID(), name: name.trim(), revision: 0, target, nodes: [], assets: [], components: [], prototype: { entryScreenId: null, interactions: [] } });
}
export function applyDesignOperation(document: DesignDocument, operation: DesignOperation): DesignDocument {
  const next = structuredClone(document);
  switch (operation.type) {
    case "import-font": {
      validateDesignFont(operation.font);
      const font = structuredClone(operation.font);
      next.fonts = [...(next.fonts ?? []).filter(existing => !(existing.family.toLowerCase() === font.family.toLowerCase() && existing.weight === font.weight && existing.style === font.style)), font];
      break;
    }
    case "rename": next.name = operation.name.trim(); break;
    case "canvas-background": next.canvasBackground = operation.color; if (operation.gradient === null) delete next.canvasBackgroundGradient; else if (operation.gradient !== undefined) next.canvasBackgroundGradient = structuredClone(operation.gradient); break;
    case "add-frame": {
      requireValue(["desktop", "mobile"].includes(operation.preset), "Unsupported frame preset");
      const mobile = operation.preset === "mobile";
      const x = next.nodes.reduce((edge, node) => Math.max(edge, node.bounds.x + node.bounds.width + 80), 0);
      next.nodes.push({ id: operation.id, name: `${mobile ? "Mobile" : "Desktop"} ${next.nodes.length + 1}`, kind: "frame", ...(mobile ? { device: "iphone" as const } : {}), children: [], bounds: { x, y: 0, width: mobile ? 390 : 1440, height: mobile ? 844 : 900 }, layout: { mode: "free", gap: 0, padding: 0, width: "fixed", height: "fixed" }, style: { fill: "#ffffff", opacity: 1, radius: 0 }, hidden: false, locked: false });
      if (!next.prototype.entryScreenId) next.prototype.entryScreenId = operation.id;
      break;
    }
    case "resize-frame": {
      const item = locateNode(next.nodes, operation.id);
      requireValue(item?.node.kind === "frame", "Frame not found"); requireEditable(item); const node = item.node;
      node.bounds.width = operation.width; node.bounds.height = operation.height; break;
    }
    default: editDesign(next, operation);
  }
  next.revision++;
  parseDesign(next);
  const existing = new Set(layoutProblems(document));
  const issue = layoutProblems(next).find(message => !existing.has(message));
  if (issue) throw new Error(issue);
  return next;
}
