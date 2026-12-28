import { convertToExcalidrawElements, FONT_FAMILY, restoreElements, newElementWith } from '@excalidraw/excalidraw';
import type { ResearchBoard } from '../research';
import { items, record, text } from './artifacts';
import { youtubeVideo } from './video';
import { fitCanvasLinks } from '../canvasLinks';
import { canvasInk } from './canvasColors';
import { choice, patchCanvasElement, textLayoutKeys, textStyles, type CanvasPalette } from './canvasPatch';

const supported = new Set(['rectangle', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'video', 'image']);
function coordinate(value: unknown, field: string, max = 100000) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > max) throw new Error(`Invalid Canvas ${field}: expected a finite number between ${-max} and ${max}.`);
  return value;
}
export function editCanvas(board: ResearchBoard, args: Record<string, unknown>, colors: CanvasPalette) {
  const previous = board.canvas?.elements ?? [];
  const fileIds = new Set(Object.keys(board.canvas?.files ?? {}));
  const ids = new Set<string>();
  const videos = new Set<string>();
  const objects = new Map<string, Record<string, unknown>>();
  const styled = new Map<string, (typeof previous)[number]>();
  const skeletons = items(args.objects, 50).map(raw => {
    const object = record(raw), id = text(object.id, 100);
    if (!/^[\w-]+$/.test(id) || ids.has(id)) throw new Error('Canvas IDs must be unique letters, numbers, underscores, or hyphens.');
    ids.add(id);
    objects.set(id, object);
    const old = previous.find(item => item.id === id);
    const customInk = object.color === undefined ? undefined : canvasInk(object.color);
    const customFill = object.fill === undefined ? object.type === 'rectangle' && colors.surface ? canvasInk(colors.surface) : undefined : object.fill === 'transparent' ? 'transparent' : canvasInk(object.fill);
    if (old) {
      if (old.isDeleted) throw new Error(`Canvas object ${id} was deleted. Use a new ID.`);
      styled.set(id, patchCanvasElement(old, object, colors, fileIds));
      return null;
    }
    const type = text(object.type);
    if (!supported.has(type)) throw new Error('Unsupported Canvas object type.');
    if (type === 'image' && !fileIds.has(text(object.fileId, 100))) throw new Error('Image fileId must reference an existing board asset.');
    const label = object.text === undefined ? '' : text(object.text, 2000);
    const x = coordinate(object.x, `${id}.x`), y = coordinate(object.y, `${id}.y`), width = coordinate(object.width, `${id}.width`, 10000), height = coordinate(object.height, `${id}.height`, 10000);
    const linear = type === 'arrow' || type === 'line';
    if (linear ? width === 0 && height === 0 : width < 1 || height < 1) throw new Error(`Invalid dimensions for ${id}: ${linear ? 'arrow/line endpoints must differ; one offset may be zero' : 'width and height must be positive'}.`);
    const style = textStyles[choice(object.textStyle, ['title', 'heading', 'body', 'caption'], 'body')];
    const textAlign = choice(object.textAlign, ['left', 'center', 'right'], 'left');
    const tone = choice(object.tone, ['default', 'muted', 'accent'], 'default');
    const ink = customInk ?? (tone === 'muted' ? colors.border : colors.text);
    if (object.rounded !== undefined && typeof object.rounded !== 'boolean') throw new Error('rounded must be a boolean.');
    const groupId = object.groupId == null ? undefined : text(object.groupId, 100);
    if (groupId !== undefined && !/^[\w-]+$/.test(groupId)) throw new Error('groupId must contain letters, numbers, underscores or hyphens.');
    let link = object.link == null ? undefined : text(object.link, 2000);
    if (link !== undefined) {
      const url = new URL(link);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Canvas links must be HTTP(S) URLs without credentials.');
      link = url.href;
    }
    if (type === 'video') {
      const video = youtubeVideo(link ?? '');
      if (!video) throw new Error('Video requires a public HTTPS YouTube video link.');
      link = video.url;
      videos.add(id);
    }
    const typography = { fontFamily: FONT_FAMILY.Helvetica, fontSize: object.textStyle === undefined ? 20 : style.size, textAlign, strokeColor: ink, customData: { omsFontWeight: style.weight } };
    return { id, type: type === 'video' ? 'rectangle' : type, x, y, width, height, roughness: 0, strokeWidth: 1,
      strokeColor: customInk ?? (type === 'rectangle' && colors.surfaceBorder ? canvasInk(colors.surfaceBorder) : colors.border), ...(customFill === undefined ? {} : { backgroundColor: customFill, fillStyle: 'solid' }), ...(link === undefined ? {} : { link }),
      ...(groupId === undefined ? {} : { groupIds: [groupId] }),
      ...(type === 'image' ? { fileId: text(object.fileId, 100) } : {}),
      ...(object.rounded && type === 'rectangle' ? { roundness: { type: 3, value: 12 } } : {}),
      ...(type === 'text' ? { ...typography, text: label || ' ', autoResize: false } : linear ? { points: [[0, 0], [width, height]], ...(label ? { label: { ...typography, text: label } } : {}) }
        : label && type !== 'video' ? { label: { ...typography, text: label } } : {}) };
  }).filter(item => item !== null);
  const remove = new Set(items(args.removeIds, 50).map(id => text(id, 100)));
  for (const id of remove) {
    if (!previous.some(item => item.id === id)) throw new Error('A Canvas object no longer exists. Read the canvas again.');
    if (ids.has(id)) throw new Error('An object cannot be replaced and removed in the same call.');
  }
  // Replaced/deleted containers own their labels; preserve all unrelated objects and assets.
  const replaced = new Set([...ids, ...remove]);
  const kept = previous.filter(item => !replaced.has(item.id) && !('containerId' in item && item.containerId && replaced.has(item.containerId) && !styled.has(item.containerId)));
  const generated = convertToExcalidrawElements(skeletons as Parameters<typeof convertToExcalidrawElements>[0], { regenerateIds: false }).map(item => {
    const object = objects.get(item.id);
    return { ...item, version: item.version + 1,
      // Excalidraw's text constructor measures an unbounded regular-weight line.
      // Restore the requested text box before wrapping with the actual font weight.
      ...(item.type === 'text' && object ? { x: object.x as number, y: object.y as number, width: object.width as number } : {}) };
  }).map(item => videos.has(item.id) && item.type === 'rectangle' ? { ...item, type: 'embeddable' as const } : item);
  // Use the editor's binding repair so deletion cannot leave dangling labels/connectors.
  // Move bound labels with their container; the renderer then remeasures them.
  for (const before of previous) {
    const after = styled.get(before.id);
    if (!after || !['x', 'y', 'width', 'height', 'type', 'angle'].some(key => objects.get(before.id)?.[key] !== undefined)) continue;
    for (const label of kept.filter(item => item.type === 'text' && item.containerId === before.id)) {
      styled.set(label.id, newElementWith(label, { x: label.x + after.x - before.x, y: label.y + after.y - before.y, angle: after.angle }));
    }
  }
  const created = generated.map(item => {
    const object = objects.get(item.id);
    if (!object) return item;
    const extras = Object.fromEntries(Object.entries(object).filter(([key]) => !['id', 'type', 'x', 'y', 'width', 'height', 'text', 'textStyle', 'textAlign', 'tone', 'rounded', 'groupId'].includes(key)));
    return patchCanvasElement(item, { id: item.id, ...extras }, colors, fileIds);
  });
  const sized = fitCanvasLinks(restoreElements([...kept.filter(item => !styled.has(item.id)), ...created, ...styled.values()], null, { repairBindings: true, refreshDimensions: true }));
  // Validate measured text, not the model's estimated height. Never save an edit
  // whose wrapped copy spills into a timestamp or another text block.
  const explicitText = sized.filter(item => item.type === 'text' && objects.has(item.id) && (!styled.has(item.id) || textLayoutKeys.some(key => objects.get(item.id)![key] !== undefined)));
  const layoutErrors: string[] = [];
  for (const item of explicitText) {
    const available = objects.get(item.id)!.height as number;
    if (available !== undefined && item.height > available + 1) layoutErrors.push(`${item.id} needs height ${Math.ceil(item.height)}, but received ${available}`);
  }
  const compared = new Set<string>();
  for (const a of explicitText) {
    for (const b of sized.filter(item => item.type === 'text' && !item.isDeleted)) {
      const key = [a.id, b.id].sort().join(':');
      if (a.id === b.id || a.angle || b.angle || compared.has(key)) continue;
      compared.add(key);
      if (Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 &&
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1) layoutErrors.push(`${a.id} overlaps ${b.id}`);
    }
  }
  if (layoutErrors.length) throw new Error(`Canvas layout was not saved: ${layoutErrors.slice(0, 8).join('; ')}. Shorten the copy or increase its box height and move the following text down. Keep the same revision; this edit did not change the board.`);
  const generatedIds = new Set(generated.map(item => item.id));
  // Dimension refresh must not reflow unrelated existing notes.
  const layoutIds = new Set(explicitText.map(item => item.id));
  for (const id of styled.keys()) if (!objects.has(id)) layoutIds.add(id);
  const byId = new Map([...kept, ...styled.values(), ...sized.filter(item => generatedIds.has(item.id) || layoutIds.has(item.id))].map(item => [item.id, item]));
  const previousIds = new Set(previous.map(item => item.id));
  // Keep existing stacking order, including when styling a container behind its text.
  const ordered = [...previous.flatMap(item => byId.has(item.id) ? [byId.get(item.id)!] : []), ...[...byId.values()].filter(item => !previousIds.has(item.id))];
  const layer = (item: typeof ordered[number]) => objects.get(item.id)?.layer ?? ('containerId' in item && item.containerId ? objects.get(item.containerId)?.layer : undefined);
  const elements = restoreElements([...ordered.filter(item => layer(item) === 'back'), ...ordered.filter(item => !layer(item)), ...ordered.filter(item => layer(item) === 'front')], null, { repairBindings: true });
  return { ...board, canvas: { engine: 'excalidraw' as const, version: 1 as const, elements, files: board.canvas?.files ?? {}, appState: board.canvas?.appState ?? { scrollX: 0, scrollY: 0, zoom: { value: 1 } } } };
}
