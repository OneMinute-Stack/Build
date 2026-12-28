// Generated from the live model. Read parseDesign for constraints.
import type { DesignIconName } from "../../../../src/services/designs/icons.ts";
export type DesignTarget = "web" | "ios" | "android";
export type ThemeBinding<T> = { token: string; darkToken?: string; light: T; dark: T };
export type DesignBindings = { fill?: ThemeBinding<string>; stroke?: ThemeBinding<string>; radius?: ThemeBinding<number>; fontFamily?: ThemeBinding<string>; fontSize?: ThemeBinding<number>; fontWeight?: ThemeBinding<number>; lineHeight?: ThemeBinding<number> };
export type DesignNode = {
  id: string; name: string; kind: "frame" | "rectangle" | "ellipse" | "text" | "image" | "icon";
  icon?: { name: DesignIconName; strokeWidth: number };
  children: DesignNode[];
  isGroup?: boolean;
  bindings?: DesignBindings;
  semantics?: { tag: "button" | "span" | "div" | "section" | "p" | "h3"; slot?: string };
  appearanceMode?: "dark" | "light";
  grid?: { mode?: "grid" | "columns" | "rows"; count?: number; margin?: number; gutter?: number; size: number; visible: boolean; opacity: number };
  bounds: { x: number; y: number; width: number; height: number };
  layout: { mode: "free" | "horizontal" | "vertical"; gap: number; padding: number; paddingSides?: { top: number; right: number; bottom: number; left: number }; width: "fixed" | "fill" | "hug"; height: "fixed" | "fill" | "hug"; align?: "start" | "center" | "end"; justify?: "start" | "center" | "end" | "space-between" };
  style: { fillGradient?: { angle: number; start: string; end: string }; fill: string; opacity: number; radius: number; stroke?: string; strokeWidth?: number; strokeOpacity?: number; clip?: boolean; strokePlacement?: "inset" | "border"; shadows?: { x: number; y: number; blur: number; spread: number; color: string }[] };
  typography?: { wrap?: "wrap" | "nowrap"; letterSpacing?: number; verticalAlign?: "top" | "center" | "bottom"; fontSize: number; fontFamily: string; fontWeight: number; lineHeight: number; align: "left" | "center" | "right" };
  hidden: boolean; locked: boolean;
  text?: string; assetId?: string; componentId?: string;
};
export type DesignInteraction = {
  id: string; sourceId: string; trigger: "click" | "tap";
  action: { type: "navigate" | "open-overlay"; screenId: string } | { type: "back" | "close-overlay" };
  transition: "instant" | "fade";
};
// References identify design intent at a revision, not verified implementation.
export type DesignReference = { designId: string; entityId: string; revision: number; kind: "document" | "node" | "component" | "interaction" };
export type DesignDocument = {
  version: 1; id: string; name: string; revision: number; target: DesignTarget;
  nodes: DesignNode[];
  assets: { id: string; path: string; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" }[];
  components: { id: string; name: string; nodeId: string }[];
  prototype: { entryScreenId: string | null; interactions: DesignInteraction[] };
};
