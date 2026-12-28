import { invoke } from '@tauri-apps/api/core';
import { imageDimensions, validateSvg } from '../imageAssets';
import { publicImageUrl, validateDesignImage, type DesignImage } from '../designs/images';
import { record, text } from '../researchAI/artifacts';
import type { DesignDocument, DesignModel } from '../designs/model';
import { locateNode } from '../designs/tree';
import { modelSettings } from './modelSettings';

type Download = { url: string; mimeType: string; dataURL: string };

async function downloadImage(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const asset = await invoke<Download>('research_fetch_image', { url });
  signal.throwIfAborted();
  if (asset.mimeType === 'image/svg+xml') validateSvg(asset.dataURL);
  const image = await imageDimensions(asset.dataURL, signal);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare the image for the Design canvas.');
  let edge = 1600;
  for (let attempt = 0; attempt < 4; attempt++) {
    const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataURL = canvas.toDataURL('image/webp', 0.9);
    if (dataURL.length <= 2_000_000) return dataURL;
    edge = Math.round(edge * 0.7);
  }
  throw new Error('Image is too large. Choose a smaller image from the same category.');
}

/** Resolve tool-supplied URLs before the atomic canvas write. Invalid links never leave empty layers. Links are used directly unless download mode is requested. */
export async function prepareCanvasMedia(name: string, args: Record<string, unknown>, signal: AbortSignal, workspace: string, document: DesignDocument) {
  const next = structuredClone(args);
  const cache = new Map<string, string | undefined>();
  let count = 0;
  async function image(value: unknown): Promise<DesignImage> {
    const raw = record(value);
    if (Object.keys(raw).some(key => !['url', 'sourceUrl', 'alt', 'fit', 'mode'].includes(key))) throw new Error('Image input requires url, sourceUrl, alt and optional fit/mode; do not supply image bytes.');
    const url = publicImageUrl(raw.url), sourceUrl = publicImageUrl(raw.sourceUrl), alt = text(raw.alt, 500).trim();
    const fit = raw.fit ?? 'cover';
    if (!alt || !['cover', 'contain'].includes(String(fit))) throw new Error('Provide an image description and cover or contain fit.');
    const mode = raw.mode ?? 'link';
    if (!['link', 'download'].includes(String(mode))) throw new Error('Image mode must be link or download.');
    const key = `${mode}:${url}`;
    let dataURL = cache.get(key);
    if (!cache.has(key)) {
      if (cache.size >= 12) throw new Error('Import at most 12 distinct images per canvas write.');
      if (mode === 'download') dataURL = await downloadImage(url, signal);
      else await imageDimensions(url, signal);
      cache.set(key, dataURL);
    }
    const result = { url, sourceUrl, alt, fit, ...(dataURL ? { dataURL } : {}) };
    validateDesignImage(result);
    return result;
  }
  const changedModels = new Map<string, DesignModel>();
  async function visit(value: unknown, depth = 0, layerId?: string) {
    signal.throwIfAborted();
    if (++count > 500 || depth > 32) throw new Error('Use at most 500 layers and 32 nesting levels per screen.');
    const node = record(value);
    if (node.model3d !== undefined) {
      const previous = layerId ? changedModels.get(layerId) ?? locateNode(document.nodes, layerId)?.node.model3d : undefined;
      const { id, view } = modelSettings(node.model3d, previous);
      const { modelPoster } = await import('../designs/modelRenderer');
      signal.throwIfAborted();
      const model = await modelPoster(workspace, id, view);
      if (layerId) changedModels.set(layerId, model);
      node.model3d = model;
    }
    if (node.kind === 'image' && !node.image) throw new Error('Image layers need a real image URL, sourceUrl and alt; empty placeholders are not supported.');
    if (node.image !== undefined) node.image = await image(node.image);
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) throw new Error('children must be an array.');
      for (const child of node.children) await visit(child, depth + 1);
    }
  }
  if (name === 'design_create_screen') await visit(next.screen);
  else if (name === 'design_edit_layers') {
    if (!Array.isArray(next.edits) || next.edits.length > 100) throw new Error('Provide 1–100 layer edits.');
    for (const value of next.edits) {
      const edit = record(value);
      await visit(edit.patch, 0, text(edit.id, 64));
    }
    if (next.insertions !== undefined) {
      if (!Array.isArray(next.insertions) || next.insertions.length > 100) throw new Error('Provide up to 100 layer insertions.');
      for (const insertion of next.insertions) {
        const nodes = record(insertion).nodes;
        if (!Array.isArray(nodes) || !nodes.length) throw new Error('Insert at least one populated layer.');
        for (const node of nodes) await visit(node);
      }
    }
  }
  signal.throwIfAborted();
  return next;
}
