import type { DesignDocument, DesignNode } from '../designs/model';
import { modelView } from '../designs/modelView';
import { locateNode } from '../designs/tree';
import { text } from '../researchAI/artifacts';
import { canvasDetail, canvasPage } from './pagination';

type Layer = { node: DesignNode; parentId: string | null; screenId: string; depth: number };

function* discover(nodes: DesignNode[], query: string, recursive: boolean, depth = 0, parentId: string | null = null, root?: string): Generator<Layer> {
  for (const node of nodes) {
    const screenId = root ?? node.id;
    if (!query || node.name.toLowerCase().includes(query) || node.text?.toLowerCase().includes(query)) {
      yield { node, parentId, screenId, depth };
    }
    if (recursive) yield* discover(node.children, query, true, depth + 1, node.id, screenId);
  }
}

function summary({ node, ...location }: Layer) {
  const { id, name, kind, bounds, hidden, locked, children } = node;
  return { id, name, kind, ...location, bounds, hidden, locked, childCount: children.length,
    ...(node.text !== undefined ? { textPreview: node.text.slice(0, 100), textLength: node.text.length } : {}) };
}

export function readLayers(document: DesignDocument, args: Record<string, unknown>) {
  const base = { designId: document.id, revision: document.revision };
  if (args.nodeId !== undefined) {
    const found = locateNode(document.nodes, text(args.nodeId, 64));
    if (!found) throw new Error('Layer not found. Search by query or list the current layers.');
    const { node, parent, ancestors } = found;
    const { children, image, model3d, ...properties } = node;
    const readable = { ...properties,
      ...(image ? { image: { url: image.url, sourceUrl: image.sourceUrl, alt: image.alt, fit: image.fit, mode: image.dataURL ? 'download' : 'link' } } : {}),
      ...(model3d ? { model3d: { id: model3d.id, ...modelView(model3d) } } : {}) };
    const fields = args.fields;
    if (fields !== undefined && (!Array.isArray(fields) || !fields.length || fields.some(key => typeof key !== 'string' || key === 'children'))) {
      throw new Error('Specify layer property names in fields. Use parentId to list children.');
    }
    const selected = fields ? Object.fromEntries(Object.entries(readable).filter(([key]) => fields.includes(key))) : readable;
    return canvasDetail({ ...base, nodeId: node.id, screenId: ancestors[0]?.id ?? node.id, parentId: parent?.id ?? null,
      depth: ancestors.length, childCount: children.length }, { node: { ...selected, id: node.id, kind: node.kind } }, args);
  }

  const query = args.query === undefined ? '' : text(args.query, 500).trim().toLowerCase();
  const parent = args.parentId === undefined ? undefined : locateNode(document.nodes, text(args.parentId, 64));
  if (args.parentId !== undefined && !parent) throw new Error('Parent layer not found.');
  const recursive = args.recursive ?? Boolean(query);
  if (typeof recursive !== 'boolean') throw new Error('recursive must be a boolean.');
  const layers = parent
    ? discover(parent.node.children, query, recursive, parent.ancestors.length + 1, parent.node.id, parent.ancestors[0]?.id ?? parent.node.id)
    : discover(document.nodes, query, recursive);
  if (parent || recursive || query) return canvasPage(base, 'layers', layers, args, summary);
  return canvasPage({ ...base, name: document.name, target: document.target, canvasBackground: document.canvasBackground,
    canvasBackgroundGradient: document.canvasBackgroundGradient,
    instruction: 'Search query across names and text, list parentId children, or use recursive=true. Inspect nodeId with optional fields. Request section for metadata or capability for native settings.' },
  'screens', layers, args, summary);
}
