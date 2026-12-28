import { gradientStops, gradientVector } from './gradients';
import type { DesignNode } from './model';

/** Render text with the same loaded browser font, wrapping and baseline as the editor. */
export function exportTextImage(element: HTMLElement, node: DesignNode, zoom: number) {
  const span = element.querySelector(':scope > span'), text = span?.firstChild;
  if (!span || !text || text.nodeType !== Node.TEXT_NODE) throw new Error(`Finish editing ${node.name} before exporting.`);
  const rect = element.getBoundingClientRect(), width = rect.width / zoom, height = rect.height / zoom;
  const scale = Math.min(4, Math.sqrt(16_000_000 / (width * height)));
  const canvas = document.createElement('canvas'); canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Text export is unavailable.');
  ctx.scale(scale, scale);
  const style = getComputedStyle(element);
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.letterSpacing = style.letterSpacing;
  ctx.fillStyle = node.style.fill;
  const gradient = node.style.fillGradient;
  if (gradient) {
    const bounds = span.getBoundingClientRect(), ox = (bounds.x - rect.x) / zoom, oy = (bounds.y - rect.y) / zoom;
    const w = bounds.width / zoom, h = bounds.height / zoom;
    let paint: CanvasGradient;
    if (gradient.type === 'radial') {
      ctx.save(); ctx.translate(ox, oy); ctx.scale(w, h);
      paint = ctx.createRadialGradient(gradient.centerX, gradient.centerY, 0, gradient.centerX, gradient.centerY, gradient.radius); ctx.restore();
    } else {
      const v = gradientVector(gradient.angle, w, h);
      paint = ctx.createLinearGradient(ox + v.x1 * w, oy + v.y1 * h, ox + v.x2 * w, oy + v.y2 * h);
    }
    for (const stop of gradientStops(gradient)) paint.addColorStop(stop.offset, stop.color);
    ctx.fillStyle = paint;
  }
  const ascent = ctx.measureText('Mg').fontBoundingBoxAscent;
  const range = document.createRange(), value = text.textContent ?? '';
  let line = '', left = 0, top = 0;
  const flush = () => { if (line) ctx.fillText(line, left, top + ascent); line = ''; };
  for (let i = 0; i < value.length;) {
    const char = String.fromCodePoint(value.codePointAt(i)!);
    range.setStart(text, i); range.setEnd(text, i + char.length); i += char.length;
    if (char === '\n') { flush(); continue; }
    const box = range.getBoundingClientRect(), nextTop = (box.top - rect.top) / zoom;
    if (line && Math.abs(nextTop - top) > 1) flush();
    if (!line) { left = (box.left - rect.left) / zoom; top = nextTop; }
    line += char;
  }
  flush(); return canvas.toDataURL('image/png');
}
