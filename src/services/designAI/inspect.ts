import { cameraOrbit, modelView } from '../designs/modelView';
import { fontAliases } from '../designs/fontAssets';
import { inspectDesignFont } from '../designs/fonts';
import { canvasPage, pageRange } from './pagination';
import { text } from '../researchAI/artifacts';
import { locateNode } from '../designs/tree';
import { flattenNodes, type DesignDocument } from '../designs/model';

/** Inspect the actual renderer, including text metrics; never infer success from JSON alone. */
export async function inspectScreen(design: DesignDocument, screenId: string, signal: AbortSignal, args: Record<string, unknown> = {}) {
  const screen = design.nodes.find(node => node.id === screenId);
  if (!screen) throw new Error('Screen not found.');
  const target = args.nodeId === undefined ? undefined : locateNode([screen], text(args.nodeId, 64))?.node;
  if (args.nodeId !== undefined && !target) throw new Error('Layer not found in this screen.');
  let root: HTMLElement | null = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    signal.throwIfAborted();
    root = document.querySelector<HTMLElement>(`[data-design-document="${CSS.escape(design.id)}"][data-design-revision="${design.revision}"] [data-design-node="${CSS.escape(screenId)}"]`);
    if (root) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!root) throw new Error('The product canvas renderer is not mounted. Open the design and inspect again.');
  const nodes = target ? [target] : flattenNodes([screen]).filter(node => !node.hidden);
  const { offset, limit } = pageRange(args);
  const elementFor = (id: string) => id === screenId ? root! : root!.querySelector<HTMLElement>(`[data-design-node="${CSS.escape(id)}"]`);
  const candidates = nodes.slice(offset, offset + limit);
  const images = candidates.flatMap(node => {
    if (node.kind !== 'image' && !node.model3d) return [];
    const image = elementFor(node.id)?.querySelector('img');
    return image ? [image] : [];
  });
  const live = candidates.filter(node => node.code).map(node => elementFor(node.id));
  await document.fonts.ready;
  await Promise.all(images.map(image => new Promise<void>((resolve, reject) => {
    if (image.complete) { resolve(); return; }
    const finish = () => { cleanup(); resolve(); };
    const abort = () => { cleanup(); reject(signal.reason); };
    const cleanup = () => { clearTimeout(timer); image.removeEventListener('load', finish); image.removeEventListener('error', finish); signal.removeEventListener('abort', abort); };
    const timer = setTimeout(finish, 8000);
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  })));
  for (let attempt = 0; attempt < 160; attempt++) {
    signal.throwIfAborted();
    if (!live.some(element => element?.querySelector('[data-creative-active="true"][data-creative-status="loading"]'))) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  signal.throwIfAborted();
  const bounds = root.getBoundingClientRect(), scale = bounds.width / root.offsetWidth;
  if (!scale || !bounds.height) throw new Error('The canvas has no measurable rendered size.');
  const aliases = fontAliases(design.id, design.fonts);
  const fontReports = new Map<string, ReturnType<typeof inspectDesignFont>>();
  const base = { designId: design.id, screenId, revision: design.revision, verification: 'Measured actual rendered DOM geometry, text overflow, image loading and empty icons. Live readiness and timeline target checks are not proof of tested playback. This is not a screenshot or reference-similarity judgment.' };
  return canvasPage(base, 'layers', nodes, args, node => {
    const element = elementFor(node.id);
    if (!element) return { id: node.id, name: node.name, issue: 'Not rendered' };
    let font: ReturnType<typeof inspectDesignFont> | undefined;
    if (node.kind === 'text') {
      const family = node.typography?.fontFamily ?? 'sans-serif', weight = node.typography?.fontWeight ?? 400, key = `${family}:${weight}:${node.typography?.fontStyle ?? 'normal'}`;
      font = fontReports.get(key) ?? inspectDesignFont(family, weight, element.ownerDocument, aliases, node.typography?.fontStyle);
      fontReports.set(key, font);
    }
    const rect = element.getBoundingClientRect(), parent = element.parentElement!.getBoundingClientRect();
    const overflow = node.id !== screenId && (rect.left < parent.left - 1 || rect.top < parent.top - 1 || rect.right > parent.right + 1 || rect.bottom > parent.bottom + 1);
    const textOverflow = node.kind === 'text' && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
    const image = node.kind === 'image' || node.model3d ? element.querySelector('img') : null;
    const imageNotLoaded = (node.kind === 'image' || !!node.model3d) && (!image?.complete || !image.naturalWidth || !image.naturalHeight);
    let emptyIcon = false;
    if (node.kind === 'icon') {
      const svg = element.querySelector('svg');
      try { const box = svg?.getBBox(); emptyIcon = !box || (!box.width && !box.height); } catch { emptyIcon = true; }
    }
    const suspectedGlyphIcon = node.kind === 'text' && /^[\s\u2190-\u2bff]+$/u.test(node.text ?? '');
    const creative = node.code ? element.querySelector<HTMLElement>('[data-creative]') : null;
    const liveComponent = node.code ? { id: node.code.id, status: creative?.dataset.creativeStatus ?? 'not-rendered', active: creative?.dataset.creativeActive === 'true', automaticMotionEligible: creative?.dataset.creativeActive === 'true' && creative.dataset.creativeStatus === 'ready' && creative.dataset.creativeReduced !== 'true' && node.code.speed > 0 } : undefined;
    const timeline = node.timeline ? { trigger: node.timeline.trigger, duration: node.timeline.duration, iterations: node.timeline.iterations, playback: node.timeline.playback, state: element.dataset.timelineState ?? 'idle', targets: node.timeline.tracks.map(track => ({ id: track.targetId, rendered: track.targetId === screenId || !!root!.querySelector(`[data-design-node="${CSS.escape(track.targetId)}"]`) })) } : undefined;
    const overlapsSystemChrome = screen.device === 'iphone' && ['text', 'icon'].includes(node.kind) && ((rect.top - bounds.top) / scale < 59 || (rect.bottom - bounds.top) / scale > screen.bounds.height - 34);
    return { ...(node.model3d ? { model3d: { id: node.model3d.id, ...modelView(node.model3d), edits: node.model3d.edits?.map(edit => edit.id) ?? [], orbit: cameraOrbit(node.model3d.camera) } } : {}), ...(font ? { font } : {}), ...(liveComponent ? { liveComponent } : {}), ...(timeline ? { timeline } : {}), ...(overlapsSystemChrome ? { overlapsSystemChrome: true } : {}), id: node.id, name: node.name, x: (rect.x - bounds.x) / scale, y: (rect.y - bounds.y) / scale, width: rect.width / scale, height: rect.height / scale, ...(overflow ? { outsideParent: true } : {}), ...(textOverflow ? { textOverflow: true } : {}), ...(imageNotLoaded ? { imageNotLoaded: true, action: node.model3d ? 'Check the local model and refresh its view with design_edit_layers.' : 'Replace with another relevant image URL, or try download mode if direct linking is blocked.' } : {}), ...(emptyIcon ? { emptyIcon: true } : {}), ...(suspectedGlyphIcon ? { suspectedGlyphIcon: true, action: 'Use a matching library icon or custom SVG paths for interface icons.' } : {}) };
  });
}
