import { imageDimensions, validateSvg } from '../imageAssets';
import { invoke } from '@tauri-apps/api/core';
import type { BinaryFileData } from '@excalidraw/excalidraw/types';
import type { ResearchBoard } from '../research';
import { text } from './artifacts';
import { editCanvas } from './canvas';
import type { CanvasPalette } from './canvasPatch';

type Download = { id: string; url: string; mimeType: BinaryFileData['mimeType']; dataURL: BinaryFileData['dataURL'] };
function https(value: unknown) {
  const url = new URL(text(value, 2000));
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Image sources require public HTTPS URLs without credentials.');
  return url.href;
}
function coordinate(value: unknown, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > max) throw new Error('Invalid image position or width.');
  return value;
}


export async function importCanvasImage(board: ResearchBoard, args: Record<string, unknown>, colors: CanvasPalette, signal: AbortSignal) {
  const id = text(args.id, 100), url = https(args.url), sourceUrl = https(args.sourceUrl);
  const x = coordinate(args.x, 100000), y = coordinate(args.y, 100000), width = coordinate(args.width, 10000);
  if (!/^[\w-]+$/.test(id) || board.canvas?.elements.some(item => item.id === id)) throw new Error('Use a new image element ID; edit an existing image with research_edit_canvas.');
  if (width < 1) throw new Error('Image width must be positive.');
  const asset = await invoke<Download>('research_fetch_image', { url });
  signal.throwIfAborted();
  if (asset.mimeType === 'image/svg+xml') validateSvg(asset.dataURL);
  const image = await imageDimensions(asset.dataURL, signal), height = width * image.naturalHeight / image.naturalWidth;
  if (height < 1 || height > 10000) throw new Error('Image aspect ratio produces an invalid height; choose a smaller width.');
  const file: BinaryFileData = { id: asset.id as BinaryFileData['id'], mimeType: asset.mimeType, dataURL: asset.dataURL, created: Date.now() };
  if (asset.mimeType === 'image/svg+xml') {
    // Excalidraw inverts SVG images in dark mode. Rasterize the original artwork
    // at high resolution so brand colors remain unchanged in either theme.
    const scale = Math.min(2048 / Math.max(image.naturalWidth, image.naturalHeight), Math.max(1, width * 2 / image.naturalWidth));
    const raster = document.createElement('canvas');
    raster.width = Math.max(1, Math.round(image.naturalWidth * scale));
    raster.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = raster.getContext('2d');
    if (!context) throw new Error('Could not prepare the image for Canvas.');
    context.drawImage(image, 0, 0, raster.width, raster.height);
    file.dataURL = raster.toDataURL('image/png') as BinaryFileData['dataURL'];
    file.mimeType = 'image/png';
  }
  const canvas = board.canvas ?? { engine: 'excalidraw', version: 1, elements: [], files: {}, appState: { scrollX: 0, scrollY: 0, zoom: { value: 1 } } };
  // Commit the asset and its element together; the canvas prunes unused files.
  const next = editCanvas({ ...board, canvas: { ...canvas, files: { ...canvas.files, [file.id]: file } } }, {
    objects: [{ id, type: 'image', fileId: file.id, x, y, width, height, link: sourceUrl }], removeIds: [],
  }, colors);
  return { ...next, canvas: { ...next.canvas!, elements: next.canvas!.elements.map(item => item.id === id
    ? { ...item, customData: { ...item.customData, imageSource: { url, resolvedUrl: asset.url, sourceUrl } } } : item) } };
}
