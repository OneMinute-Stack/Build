import { validateGradient, type DesignGradient } from "./gradients.ts";
// Stable serialized names, independent of the rendering library.
export const designIconNames = ["arrow-right", "plus", "download", "play", "chevron-down", "trash-2", "command", "chevron-right", "chevron-left", "arrow-left", "check", "x", "search", "menu", "settings", "user", "users", "globe", "languages", "moon", "sun", "wifi", "map-pin", "navigation", "accessibility", "bug", "flag", "mail", "pencil", "camera", "image", "bell", "heart", "star", "home", "shopping-cart", "credit-card", "calendar", "clock", "lock", "log-out", "phone", "info", "circle-help", "external-link", "upload", "filter", "more-horizontal"] as const;
export type DesignIconName = typeof designIconNames[number];
export type DesignIconData = { strokeWidth: number } & (
  | { name: DesignIconName; svg?: never }
  | { name: "custom"; svg: { viewBox: [number, number, number, number]; paths: { d: string; fill?: string; stroke?: string; fillGradient?: DesignGradient; strokeGradient?: DesignGradient; fillRule?: "nonzero" | "evenodd" }[] } }
);

export function validateDesignIcon(value: unknown): asserts value is DesignIconData {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Icon properties are required.");
  const icon = value as DesignIconData;
  if (!Number.isFinite(icon.strokeWidth) || icon.strokeWidth < 0.5 || icon.strokeWidth > 4) throw new Error("Icon strokeWidth must be a number between 0.5 and 4 (use 2 for default weight).");
  if (icon.name !== "custom") {
    if (!designIconNames.includes(icon.name) || icon.svg !== undefined) throw new Error("Unsupported icon. Choose a library name or custom SVG paths.");
    return;
  }
  const svg = icon.svg;
  if (!svg || !Array.isArray(svg.viewBox) || svg.viewBox.length !== 4 || svg.viewBox.some(n => !Number.isFinite(n) || Math.abs(n) > 10000) || svg.viewBox[2] <= 0 || svg.viewBox[3] <= 0) throw new Error("Custom icons require a valid SVG viewBox.");
  if (!Array.isArray(svg.paths) || !svg.paths.length || svg.paths.length > 64) throw new Error("Custom icons require 1–64 SVG paths.");
  let length = 0;
  for (const path of svg.paths) {
    if (!path || typeof path !== "object" || Object.keys(path).some(key => !["d", "fill", "stroke", "fillRule", "fillGradient", "strokeGradient"].includes(key))) throw new Error("Use static SVG path properties only.");
    if (typeof path.d !== "string" || !/^[Mm]/.test(path.d.trim()) || !/^[MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]+$/.test(path.d) || (length += path.d.length) > 24000) throw new Error("Invalid or oversized SVG path.");
    for (const paint of [path.fill, path.stroke]) if (paint !== undefined && !/^(none|currentColor|#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8})$/i.test(paint)) throw new Error("SVG path paint must be a hex color, currentColor or none.");
    for (const paint of [path.fillGradient, path.strokeGradient]) if (paint !== undefined) validateGradient(paint);
    if (path.fillRule !== undefined && !["nonzero", "evenodd"].includes(path.fillRule)) throw new Error("Invalid SVG fill rule.");
  }
}
