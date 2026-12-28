import { gradientCss } from "../../services/designs/gradients.ts";
import { designFontFamily } from "../../services/designs/fonts.ts";
import { expandHex } from "../../services/brandKit/color.ts";
import type { CSSProperties } from "react";
import type { DesignNode } from "../../services/designs/model";
export function nodeStyle(node: DesignNode, parent: DesignNode | null, bounds = node.bounds, fonts: Record<string, string> = {}): CSSProperties {
  const flowing = parent && parent.layout.mode !== "free", horizontal = parent?.layout.mode === "horizontal";
  const auto = node.kind === "frame" && node.layout.mode !== "free";
  const crossFill = flowing && node.layout[horizontal ? "height" : "width"] === "fill";
  const mainFill = flowing && node.layout[horizontal ? "width" : "height"] === "fill";
  const typography = node.typography;
  const stroke = expandHex(node.style.stroke ?? "#000000");
  const strokeAlpha = (stroke.length === 9 ? parseInt(stroke.slice(7), 16) / 255 : 1) * (node.style.strokeOpacity ?? 1);
  const strokeColor = `${stroke.slice(0, 7)}${Math.round(strokeAlpha * 255).toString(16).padStart(2, "0")}`;
  const sides = node.layout.paddingSides;
  const shadows = (node.style.shadows ?? []).map(shadow => `${shadow.x}px ${shadow.y}px ${shadow.blur}px ${shadow.spread}px ${shadow.color}`);
  if (node.style.strokeWidth && !node.style.strokeGradient && node.style.strokePlacement !== "border") shadows.unshift(`inset 0 0 0 ${node.style.strokeWidth}px ${strokeColor}`);
  return {
    boxSizing: "border-box", minWidth: 0, minHeight: 0, whiteSpace: typography?.wrap === "nowrap" ? "nowrap" : "pre-wrap", overflowWrap: typography?.wrap === "nowrap" ? "normal" : "break-word",
    position: flowing ? "relative" : "absolute", left: flowing ? undefined : bounds.x, top: flowing ? undefined : bounds.y,
    width: node.layout.width === "hug" ? "max-content" : node.layout.width === "fill" && flowing ? undefined : bounds.width,
    height: node.layout.height === "hug" ? "max-content" : node.layout.height === "fill" && flowing ? undefined : bounds.height,
    flex: mainFill ? "1 1 0px" : "0 0 auto", alignSelf: crossFill ? "stretch" : undefined,
    display: auto || node.kind === "text" ? "flex" : "block", flexDirection: node.kind === "text" || node.layout.mode === "vertical" ? "column" : "row",
    alignItems: node.kind === "text" ? "stretch" : node.layout.align === "center" ? "center" : node.layout.align === "end" ? "flex-end" : "flex-start",
    justifyContent: node.kind === "text" ? (typography?.verticalAlign === "center" ? "center" : typography?.verticalAlign === "bottom" ? "flex-end" : "flex-start") : node.layout.justify === "center" ? "center" : node.layout.justify === "end" ? "flex-end" : node.layout.justify === "space-between" ? "space-between" : "flex-start",
    gap: auto ? node.layout.gap : undefined, padding: auto ? sides ? `${sides.top}px ${sides.right}px ${sides.bottom}px ${sides.left}px` : node.layout.padding : undefined,
    background: node.kind === "text" || node.kind === "icon" ? "transparent" : node.kind !== "image" && node.style.fillGradient ? gradientCss(node.style.fillGradient) : node.style.fill, color: node.kind === "text" || node.kind === "icon" ? node.style.fill : undefined,
    opacity: node.style.opacity, borderRadius: node.device ? 44 : node.kind === "ellipse" ? "50%" : node.style.radius,
    border: node.style.strokePlacement === "border" ? `${node.style.strokeWidth ?? 0}px solid ${node.style.strokeGradient ? "transparent" : strokeColor}` : undefined,
    boxShadow: shadows.length ? shadows.join(", ") : undefined,
    overflow: node.device ? "visible" : (node.style.clip ?? node.kind === "frame") ? "hidden" : "visible", fontSize: typography?.fontSize ?? 24,
    letterSpacing: typography?.letterSpacing ?? 0, fontFamily: designFontFamily(typography?.fontFamily, fonts), fontStyle: typography?.fontStyle ?? "normal", fontWeight: typography?.fontWeight ?? 400, lineHeight: typography?.lineHeight ?? 1.4, textAlign: typography?.align ?? "left",
  };
}
