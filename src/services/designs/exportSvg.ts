import { invoke } from '@tauri-apps/api/core';
import { gradientStops, gradientVector, type DesignGradient } from './gradients';
import { nodeAppearanceMode, resolveNodeAppearance } from './appearance';
import { locateNode } from './tree';
import type { DesignDocument, DesignNode } from './model';
import { exportTextImage } from './exportText';

const ns = 'http://www.w3.org/2000/svg';
export function svgElement(tag: string, attributes: Record<string, string | number> = {}) {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

/** Export measured layout, not editor chrome or a screenshot of the canvas. */
export async function selectionSvg(design: DesignDocument, id: string, canvas: HTMLElement, zoom: number, signal: AbortSignal) {
  await document.fonts.ready;
  signal.throwIfAborted();
  const location = locateNode(design.nodes, id);
  if (!location) throw new Error('Select an artwork layer to export.');
  const elements = new Map(Array.from(canvas.querySelectorAll<HTMLElement>('[data-design-node]')).map(element => [element.dataset.designNode!, element]));
  const root = elements.get(id);
  if (!root || zoom <= 0) throw new Error('The selected artwork is not visible.');
  const origin = root.getBoundingClientRect();
  const width = origin.width / zoom, height = origin.height / zoom;
  if (!width || !height) throw new Error('The selected artwork has no visible bounds.');
  const svg = svgElement('svg', { xmlns: ns, width, height, viewBox: `0 0 ${width} ${height}` });
  const defs = svgElement('defs'); svg.append(defs);
  let sequence = 0;
  const images = new Map<string, Promise<string>>();
  const paint = (color: string, gradient: DesignGradient | undefined, w: number, h: number) => {
    if (!gradient) return color;
    const name = `export-paint-${++sequence}`;
    const g = gradient.type === 'radial'
      ? svgElement('radialGradient', { id: name, gradientUnits: 'userSpaceOnUse', gradientTransform: `scale(${w} ${h})`, cx: gradient.centerX, cy: gradient.centerY, r: gradient.radius })
      : svgElement('linearGradient', { id: name, gradientUnits: 'userSpaceOnUse', ...Object.fromEntries(Object.entries(gradientVector(gradient.angle, w, h)).map(([key, value]) => [key, value * (key.startsWith('x') ? w : h)])) });
    for (const stop of gradientStops(gradient)) g.append(svgElement('stop', { offset: stop.offset, 'stop-color': stop.color }));
    defs.append(g); return `url(#${name})`;
  };
  const embeddedImage = (url: string) => {
    let pending = images.get(url);
    if (!pending) {
      pending = url.startsWith('data:image/') ? Promise.resolve(url) : invoke<{ dataURL: string }>('research_fetch_image', { url }).then(asset => asset.dataURL);
      images.set(url, pending);
    }
    return pending;
  };
  const visit = async (source: DesignNode, inherited: 'light' | 'dark', parentX: number, parentY: number): Promise<SVGElement | null> => {
    signal.throwIfAborted();
    if (source.hidden) return null;
    if (source.code) throw new Error('Live components cannot be exported as static artwork yet. Select an icon or artwork group.');
    const element = elements.get(source.id);
    if (!element) throw new Error(`Could not measure ${source.name}. Try exporting again after the canvas finishes loading.`);
    if (element.getAnimations().some(animation => animation.playState === 'running')) throw new Error('Stop animation playback before exporting.');
    const mode = nodeAppearanceMode(source, inherited), node = resolveNodeAppearance(source, mode);
    const rect = element.getBoundingClientRect(), w = rect.width / zoom, h = rect.height / zoom;
    const x = (rect.x - origin.x) / zoom, y = (rect.y - origin.y) / zoom;
    const group = svgElement('g', { transform: `translate(${x - parentX} ${y - parentY})`, opacity: node.style.opacity });
    const radius = node.device ? 44 : node.style.radius;
    const shape = (inset = 0) => node.kind === 'ellipse'
      ? svgElement('ellipse', { cx: w / 2, cy: h / 2, rx: Math.max(0, w / 2 - inset), ry: Math.max(0, h / 2 - inset) })
      : svgElement('rect', { x: inset, y: inset, width: Math.max(0, w - inset * 2), height: Math.max(0, h - inset * 2), rx: Math.max(0, radius - inset) });
    const clipped = node.device || (node.style.clip ?? node.kind === 'frame') || node.kind === 'image';
    const content = svgElement('g');
    if (clipped) {
      const clipId = `export-clip-${++sequence}`, clip = svgElement('clipPath', { id: clipId });
      clip.append(shape()); defs.append(clip); content.setAttribute('clip-path', `url(#${clipId})`);
    }
    // CSS box shadows follow the layer box, rather than its internal SVG paths.
    for (const shadow of [...(node.style.shadows ?? [])].reverse()) {
      const filterId = `export-shadow-${++sequence}`;
      const filter = svgElement('filter', { id: filterId, x: '-200%', y: '-200%', width: '500%', height: '500%', 'color-interpolation-filters': 'sRGB' });
      filter.append(svgElement('feGaussianBlur', { stdDeviation: shadow.blur / 2 })); defs.append(filter);
      const silhouette = shape(-shadow.spread);
      silhouette.setAttribute('fill', shadow.color); silhouette.setAttribute('filter', `url(#${filterId})`);
      silhouette.setAttribute('transform', `translate(${shadow.x} ${shadow.y})`); group.append(silhouette);
    }
    if (node.kind !== 'text' && node.kind !== 'icon') {
      const background = shape(); background.setAttribute('fill', paint(node.style.fill, node.kind === 'image' ? undefined : node.style.fillGradient, w, h)); content.append(background);
    }
    if (node.model3d) {
      content.append(svgElement('image', { width: w, height: h, href: node.model3d.poster, preserveAspectRatio: 'xMidYMid meet' }));
    } else if (node.kind === 'icon') {
      const original = element.querySelector(':scope > svg');
      if (!original) throw new Error(`The icon ${node.name} is not ready to export.`);
      const icon = original.cloneNode(true) as SVGElement;
      icon.removeAttribute('style'); icon.removeAttribute('class'); icon.setAttribute('width', String(w)); icon.setAttribute('height', String(h));
      icon.setAttribute('color', node.style.fill); content.append(icon);
    } else if (node.kind === 'image') {
      if (!node.image) throw new Error(`The image ${node.name} is missing.`);
      const data = await embeddedImage(node.image.dataURL ?? node.image.url);
      signal.throwIfAborted();
      content.append(svgElement('image', { width: w, height: h, href: data, preserveAspectRatio: node.image.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice' }));
      if (node.style.fillGradient) { const overlay = shape(); overlay.setAttribute('fill', paint(node.style.fill, node.style.fillGradient, w, h)); content.append(overlay); }
    } else if (node.kind === 'text' && node.text) {
      // Browser fonts include WOFF/variable/custom faces. Keep their exact appearance
      // without silently substituting a different system font in native exporters.
      content.append(svgElement('image', { width: w, height: h, href: exportTextImage(element, node, zoom), preserveAspectRatio: 'none' }));
    }
    for (const child of node.children) { const rendered = await visit(child, mode, x, y); if (rendered) content.append(rendered); }
    if (node.style.strokeWidth) {
      const stroke = shape(node.style.strokeWidth / 2);
      stroke.setAttribute('fill', 'none'); stroke.setAttribute('stroke', paint(node.style.stroke ?? '#000000', node.style.strokeGradient, w, h));
      stroke.setAttribute('stroke-width', String(node.style.strokeWidth)); stroke.setAttribute('stroke-opacity', String(node.style.strokeOpacity ?? 1)); content.append(stroke);
    }
    group.append(content); return group;
  };
  const mode = location.ancestors.reduce<'light' | 'dark'>((mode, ancestor) => nodeAppearanceMode(ancestor, mode), 'light');
  const artwork = await visit(location.node, mode, 0, 0);
  if (!artwork) throw new Error('The selected artwork is hidden.');
  svg.append(artwork);
  return new XMLSerializer().serializeToString(svg);
}
