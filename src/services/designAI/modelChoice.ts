import { imageDimensions } from '../imageAssets';
import { text, type ResearchToolContext } from '../researchAI/artifacts';

export type Crop = [number, number, number, number];
export type ModelChoice = {
  id: string; threadId: string; turnId?: string; name: string; image: string;
  status?: string; error?: string;
  approve: (workspace: string, connect: boolean) => void;
  useSvg: () => void;
};

function coordinates(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(n => typeof n === 'number' && n >= 0 && n <= 1);
}

export function modelQuestion(args: Record<string, unknown>, context: ResearchToolContext) {
  const name = text(args.name, 100).trim();
  const refs = context.referenceImages ?? [];
  const reference = args.referenceId ? refs.find(image => image.id === args.referenceId) : refs[refs.length - 1];
  if (!context.threadId || !name) throw new Error('Name the 3D subject in an active conversation.');
  if (args.referenceId && !reference) throw new Error('Read the canvas for the available attachment IDs.');
  if (!reference || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(reference.url) || reference.url.length > 7_000_000) {
    throw new Error('No original image is available in this conversation. Continue with editable SVG and explain the limitation. Do not request an upload.');
  }
  const crop = args.crop;
  if (!coordinates(crop, 4) || crop[2] <= crop[0] || crop[3] <= crop[1]) throw new Error('Locate the object in the original image and retry with normalized [left, top, right, bottom] bounds. Do not ask the user to crop.');
  const outline = args.outline;
  if (outline !== undefined && (!Array.isArray(outline) || outline.length < 3 || outline.length > 100 || !outline.every(point => coordinates(point, 2)))) throw new Error('Use 3–100 normalized outline points.');
  if (!outline && crop[0] === 0 && crop[1] === 0 && crop[2] === 1 && crop[3] === 1) {
    throw new Error('Isolate the object with tighter bounds or a silhouette outline. Do not send the entire reference.');
  }
  return { id: crypto.randomUUID(), threadId: context.threadId, name, reference: reference.url, crop: crop as Crop, outline };
}

// Draw from the attachment itself, never the downscaled thumbnail in the transcript.
export async function prepareModelCrop(url: string, crop: Crop, signal: AbortSignal, outline?: number[][]) {
  const image = await imageDimensions(url, signal);
  const w = image.naturalWidth, h = image.naturalHeight;
  const [left, top, right, bottom] = crop;
  const width = (right - left) * w, height = (bottom - top) * h;
  if (Math.min(width, height) < 16) throw new Error('The detected area is too small. Recalculate the object bounds from the original reference.');
  const edge = Math.max(width, height);
  const scale = Math.min(4, 2048 / edge);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image preparation unavailable.');
  ctx.imageSmoothingQuality = 'high';
  if (outline) {
    ctx.beginPath();
    for (const [x, y] of outline) ctx.lineTo((x - left) * w * scale, (y - top) * h * scale);
    ctx.closePath(); ctx.clip();
  }
  ctx.drawImage(image, left * w, top * h, width, height, 0, 0, canvas.width, canvas.height);
  return { image: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}

export function modelAnswer(name: string, id?: string) {
  if (!id) return { name, method: 'svg', instruction: 'Recreate this asset with editable grouped native shapes and custom SVG paths. No 3D interaction. Continue the design.' };
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid generated model.');
  return { name, method: 'meshy', model3d: { id }, instruction: 'Use this model ID on a transparent rectangle leaf. Match the reference camera and lighting using capabilities.model3d in design_create_screen or design_edit_layers. Keep text and controls separate.' };
}
