import { FONT_FAMILY, newElementWith } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { items, text } from './artifacts';
import { canvasInk } from './canvasColors';
import { youtubeVideo } from './video';

export type CanvasPalette = { text: string; border: string; surface?: string; surfaceBorder?: string };
export const textStyles = { title: { size: 32, weight: 700 }, heading: { size: 22, weight: 700 }, body: { size: 18, weight: 400 }, caption: { size: 14, weight: 400 } };
export const textLayoutKeys = ['text', 'textStyle', 'fontSize', 'fontFamily', 'fontWeight', 'textAlign', 'width', 'height', 'x', 'y'];
const fields = new Set(['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'text', 'textStyle', 'textAlign', 'tone', 'color', 'fill', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'rounded', 'cornerRadius', 'groupId', 'groupIds', 'link', 'fontSize', 'fontFamily', 'fontWeight', 'locked', 'layer', 'points', 'startArrowhead', 'endArrowhead', 'fileId']);
export function number(value: unknown, field: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid Canvas ${field}: expected a number between ${min} and ${max}.`);
  return value;
}
export function choice<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !values.includes(value as T)) throw new Error(`Expected one of: ${values.join(', ')}.`);
  return value as T;
}
export function canvasLink(value: unknown) {
  if (value === null) return null;
  const url = new URL(text(value, 2000));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Canvas links must be HTTP(S) URLs without credentials.');
  return url.href;
}

// Patch existing objects instead of reconstructing them from a limited skeleton.
// Only explicitly supplied properties change; native metadata/assets stay intact.
export function patchCanvasElement(element: ExcalidrawElement, args: Record<string, unknown>, colors: CanvasPalette, fileIds: Set<string>): ExcalidrawElement {
  for (const key of Object.keys(args)) if (!fields.has(key)) throw new Error(`Unsupported Canvas property: ${key}.${key === 'url' ? ' Use link for this source URL; rename the field instead of removing the source. No edit was applied.' : ''}`);
  const updates: Record<string, unknown> = {};
  const linear = element.type === 'arrow' || element.type === 'line';
  const shape = ['rectangle', 'ellipse', 'diamond'].includes(element.type);
  if (args.type !== undefined && args.type !== element.type && !(args.type === 'video' && element.type === 'embeddable')) {
    if (!shape || !['rectangle', 'ellipse', 'diamond'].includes(String(args.type))) throw new Error('Type changes are supported between rectangle, ellipse and diamond. Keep other object types.');
    updates.type = args.type;
  }
  for (const key of ['x', 'y']) if (args[key] !== undefined) updates[key] = number(args[key], key, -100000, 100000);
  for (const key of ['width', 'height']) if (args[key] !== undefined) updates[key] = number(args[key], key, linear || element.type === 'freedraw' ? -10000 : 1, 10000);
  if (args.angle !== undefined) updates.angle = number(args.angle, 'angle', -360, 360) * Math.PI / 180;
  if (args.color !== undefined) updates.strokeColor = canvasInk(args.color);
  else if (args.tone !== undefined) {
    const tone = choice(args.tone, ['default', 'muted', 'accent'], 'default');
    // Retain the old tone name for existing conversations, with neutral ink.
    updates.strokeColor = tone === 'muted' ? colors.border : element.type === 'text' ? colors.text : colors.surfaceBorder ? canvasInk(colors.surfaceBorder) : colors.border;
  }
  if (args.fill !== undefined) {
    if (!shape && element.type !== 'line' && element.type !== 'freedraw') throw new Error('Fill applies to shapes and paths.');
    updates.backgroundColor = args.fill === 'transparent' ? 'transparent' : canvasInk(args.fill);
    updates.fillStyle = 'solid';
  }
  if (args.fillStyle !== undefined) updates.fillStyle = choice(args.fillStyle, ['solid', 'hachure', 'cross-hatch', 'zigzag'], 'solid');
  if (args.strokeStyle !== undefined) updates.strokeStyle = choice(args.strokeStyle, ['solid', 'dashed', 'dotted'], 'solid');
  for (const [key, max] of [['strokeWidth', 20], ['roughness', 3], ['opacity', 100]] as const) if (args[key] !== undefined) updates[key] = number(args[key], key, 0, max);
  // Excalidraw restores zero stroke widths to its default; transparent ink is
  // its supported representation of a borderless surface.
  if (args.strokeWidth === 0) { updates.strokeWidth = 1; updates.strokeColor = 'transparent'; }
  if (args.rounded !== undefined || args.cornerRadius !== undefined) {
    if (!shape && !linear) throw new Error('Rounded corners apply to shapes and connectors.');
    if (args.rounded !== undefined && typeof args.rounded !== 'boolean') throw new Error('rounded must be a boolean.');
    updates.roundness = args.cornerRadius !== undefined ? { type: 3, value: number(args.cornerRadius, 'cornerRadius', 0, 1000) } : args.rounded ? { type: 3 } : null;
  }
  if (args.locked !== undefined) {
    if (typeof args.locked !== 'boolean') throw new Error('locked must be a boolean.');
    updates.locked = args.locked;
  }
  if (args.groupId !== undefined || args.groupIds !== undefined) {
    if (args.groupId !== undefined && args.groupIds !== undefined) throw new Error('Use groupId or groupIds, not both.');
    updates.groupIds = (args.groupIds !== undefined ? items(args.groupIds, 20) : args.groupId === null ? [] : [args.groupId]).map(value => {
      const id = text(value, 100);
      if (!/^[\w-]+$/.test(id)) throw new Error('Group IDs must contain letters, numbers, underscores or hyphens.');
      return id;
    });
  }
  if (args.link !== undefined) {
    updates.link = canvasLink(args.link);
    if (element.type === 'embeddable' && !youtubeVideo(String(updates.link ?? ''))) throw new Error('Video requires a public HTTPS YouTube video link.');
  }
  const typography = ['text', 'textStyle', 'textAlign', 'fontSize', 'fontFamily', 'fontWeight'];
  if (typography.some(key => args[key] !== undefined)) {
    if (element.type !== 'text') throw new Error('Edit typography through the text element ID returned by research_read_artifact.');
    if (args.text !== undefined) updates.text = updates.originalText = text(args.text, 2000) || ' ';
    if (args.textStyle !== undefined) {
      const style = textStyles[choice(args.textStyle, ['title', 'heading', 'body', 'caption'], 'body')];
      updates.fontSize = style.size;
      updates.customData = { ...element.customData, omsFontWeight: style.weight };
    }
    if (args.fontSize !== undefined) updates.fontSize = number(args.fontSize, 'fontSize', 8, 200);
    if (args.fontFamily !== undefined) updates.fontFamily = FONT_FAMILY[choice(args.fontFamily, ['Helvetica', 'Virgil', 'Cascadia'], 'Helvetica')];
    if (args.fontWeight !== undefined) {
      if (args.fontWeight !== 400 && args.fontWeight !== 700) throw new Error('fontWeight must be 400 or 700.');
      updates.customData = { ...element.customData, ...(updates.customData as object ?? {}), omsFontWeight: args.fontWeight };
    }
    if (args.textAlign !== undefined) updates.textAlign = choice(args.textAlign, ['left', 'center', 'right'], 'left');
  }
  if (element.type === 'text' && textLayoutKeys.some(key => args[key] !== undefined)) {
    updates.text = updates.originalText ?? element.originalText;
    if (args.width !== undefined) updates.autoResize = false;
  }
  if (linear || element.type === 'freedraw') {
    let points = element.points.map(point => [...point]);
    if (args.points !== undefined) {
      points = items(args.points, 500).map(value => {
        const pair = items(value, 2);
        if (pair.length !== 2) throw new Error('Each point requires x and y.');
        return pair.map(value => number(value, 'point', -10000, 10000));
      });
      if (points.length < 2 || points[0][0] || points[0][1]) throw new Error('Paths require at least two points, beginning at [0, 0].');
    } else if (args.width !== undefined || args.height !== undefined) {
      points = points.map(([x, y], index) => [args.width === undefined ? x : element.width ? x * Number(args.width) / element.width : index / (points.length - 1) * Number(args.width), args.height === undefined ? y : element.height ? y * Number(args.height) / element.height : index / (points.length - 1) * Number(args.height)]);
    }
    if (args.points !== undefined || args.width !== undefined || args.height !== undefined) {
      updates.points = points;
      updates.width = Math.max(...points.map(p => p[0])) - Math.min(...points.map(p => p[0]));
      updates.height = Math.max(...points.map(p => p[1])) - Math.min(...points.map(p => p[1]));
      if (!updates.width && !updates.height) throw new Error('Path endpoints must differ.');
      if (element.type === 'freedraw' && args.points !== undefined) { updates.pressures = []; updates.simulatePressure = true; }
    }
  } else if (args.points !== undefined) throw new Error('Points apply to connectors and freehand paths.');
  for (const key of ['startArrowhead', 'endArrowhead']) if (args[key] !== undefined) {
    if (!linear) throw new Error('Arrowheads apply to connectors.');
    updates[key] = args[key] === null ? null : choice(args[key], ['arrow', 'bar', 'dot', 'circle', 'circle_outline', 'triangle', 'triangle_outline', 'diamond', 'diamond_outline'], 'arrow');
  }
  if (args.fileId !== undefined) {
    if (element.type !== 'image' || !fileIds.has(text(args.fileId, 100))) throw new Error('Image fileId must reference an existing board asset.');
    updates.fileId = args.fileId;
  }
  if (args.layer !== undefined) choice(args.layer, ['front', 'back'], 'front');
  return newElementWith(element, updates);
}
