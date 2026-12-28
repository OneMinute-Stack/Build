import type { DesignNode } from "./model";
export type Viewport = { x: number; y: number; zoom: number };
export const clampZoom = (zoom: number) => Math.max(0.05, Math.min(4, zoom));
export function zoomAt(view: Viewport, zoom: number, x: number, y: number): Viewport {
  const next = clampZoom(zoom);
  return { x: x - (x - view.x) * next / view.zoom, y: y - (y - view.y) * next / view.zoom, zoom: next };
}
export function fitFrames(nodes: DesignNode[], width: number, height: number): Viewport {
  const visible = nodes.filter(node => !node.hidden);
  if (!visible.length) return { x: 64, y: 64, zoom: 1 };
  const left = Math.min(...visible.map(node => node.bounds.x)), top = Math.min(...visible.map(node => node.bounds.y));
  const right = Math.max(...visible.map(node => node.bounds.x + node.bounds.width)), bottom = Math.max(...visible.map(node => node.bounds.y + node.bounds.height));
  const zoom = clampZoom(Math.min(Math.max(1, width - 96) / (right - left), Math.max(1, height - 96) / (bottom - top), 1));
  return { x: (width - (right - left) * zoom) / 2 - left * zoom, y: (height - (bottom - top) * zoom) / 2 - top * zoom, zoom };
}
