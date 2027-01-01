import type { DesignReferenceImage } from "../designAI/referenceColors";
import type { JSONContent } from '@tiptap/react';
import type { ResearchBoard } from '../research';
import { canvasDisplayColor } from './canvasColors.ts';

export type ArtifactKind = 'document' | 'canvas';
export type ResearchToolContext = { signal: AbortSignal; referenceImages?: DesignReferenceImage[]; designPrompt?: string; boardId?: string; threadId?: string; previousThreadId?: string; turnId?: string; toolCallId?: string; anchorItemId?: string; designId?: string; userText?: string };
export type ResearchToolHandler = (name: string, args: unknown, context: ResearchToolContext) => Promise<unknown>;
export type ArtifactStore = {
  getBoards: () => ResearchBoard[];
  active: () => string | null;
  create: (name: string) => string;
  update: (board: ResearchBoard) => void;
  flush: () => Promise<boolean>;
};
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
}
export function text(value: unknown, max = 2000): string {
  if (typeof value !== 'string' || value.length > max) throw new Error(`Expected text of at most ${max} characters.`);
  return value;
}
export function integer(value: unknown, fallback = 0, max = 100000): number {
  const number = value ?? fallback;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > max) throw new Error('Invalid range.');
  return number;
}
export function items(value: unknown, max = 100): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`Expected at most ${max} items.`);
  return value;
}
export async function artifactRevision(board: ResearchBoard, kind: ArtifactKind) {
  const content = kind === 'document' ? board.document ?? null : board.canvas?.elements ?? [];
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
function sourceUrl(value: unknown) {
  if (value === undefined) return undefined;
  const url = new URL(text(value));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Source links must use HTTP or HTTPS.');
  return url.href;
}
export function documentBlocks(value: unknown): JSONContent[] {
  return items(value).map(raw => {
    const block = record(raw), value = text(block.text, 10000), url = sourceUrl(block.url);
    const content = value ? [{ type: 'text', text: value, ...(url ? { marks: [{ type: 'link', attrs: { href: url } }] } : {}) }] : [];
    const paragraph = { type: 'paragraph', content };
    switch (block.type) {
      case 'paragraph': return paragraph;
      case 'heading': {
        const level = integer(block.level, 2, 3);
        if (!level) throw new Error('Heading level must be 1, 2, or 3.');
        return { type: 'heading', attrs: { level }, content };
      }
      case 'bullet': case 'numbered': return { type: block.type === 'bullet' ? 'bulletList' : 'orderedList', content: [{ type: 'listItem', content: [paragraph] }] };
      case 'quote': return { type: 'blockquote', content: [paragraph] };
      case 'code': return { type: 'codeBlock', content };
      default: throw new Error('Unsupported Document block type.');
    }
  });
}
export function spliceDocument(board: ResearchBoard, args: Record<string, unknown>): ResearchBoard {
  const content = [...(board.document?.content ?? [])];
  const index = integer(args.index), count = integer(args.deleteCount);
  if (index > content.length || index + count > content.length) throw new Error('Document changed or block range is invalid. Read it again.');
  content.splice(index, count, ...documentBlocks(args.blocks));
  return { ...board, document: { ...board.document, type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] } };
}
function readable(value: unknown): unknown {
  if (typeof value === 'string') return value.startsWith('data:') ? '[embedded asset omitted]' : value.slice(0, 12000);
  if (Array.isArray(value)) return value.map(readable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, value]) => [key, readable(value)]));
  return value;
}
export async function readArtifact(board: ResearchBoard, kind: ArtifactKind, offset: number, limit: number) {
  const source = kind === 'document' ? board.document?.content ?? [] : (board.canvas?.elements ?? []).filter(item => !item.isDeleted).map(item => {
    const element = item as unknown as Record<string, unknown>;
    return { ...Object.fromEntries(['id', 'type', 'x', 'y', 'width', 'height', 'text', 'link', 'containerId', 'boundElements', 'startBinding', 'endBinding', 'fontSize', 'fontFamily', 'textAlign', 'groupIds', 'frameId', 'opacity', 'locked', 'strokeWidth', 'strokeStyle', 'fillStyle', 'roughness', 'roundness', 'fileId', 'points', 'startArrowhead', 'endArrowhead'].filter(key => key in element).map(key => [key, element[key]])), imageSource: item.type === 'image' ? item.customData?.imageSource : undefined, angle: item.angle * 180 / Math.PI, fontWeight: item.type === 'text' ? item.customData?.omsFontWeight ?? 400 : undefined, color: canvasDisplayColor(item.strokeColor), fill: canvasDisplayColor(item.backgroundColor) };
  });
  const page: unknown[] = [];
  let size = 0;
  for (const item of source.slice(offset, offset + limit)) {
    const next = readable(item), length = JSON.stringify(next).length;
    if (size + length > 32000) {
      if (!page.length) page.push({ truncated: true, excerpt: JSON.stringify(next).slice(0, 24000) });
      break;
    }
    page.push(next); size += length;
  }
  return { boardId: board.id, name: board.name, artifact: kind, revision: await artifactRevision(board, kind), offset, total: source.length, items: page, nextOffset: offset + page.length < source.length ? offset + page.length : null };
}
