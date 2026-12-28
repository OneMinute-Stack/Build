import type { JSONContent } from '@tiptap/react';
import type { ResearchBoard } from '../research';
import { documentBlocks, items, record, text } from '../researchAI/artifacts';

export type DirectionOption = { id: string; title: string; reference: string; description: string; sourceUrl: string; imageElementId: string | null };
export type DirectionDecision = { id: string; title: string; options: DirectionOption[]; revision: string; turnId?: string; toolCallId?: string; anchorItemId?: string; approval?: { revision: string; optionId: string; notes: string; approvedAt: string } };
export type DesignPlan = { version: 1; conversationIds: string[]; designIds: string[]; decisions: DirectionDecision[] };
export function linkedPlan(boards: ResearchBoard[], threadId: string) {
  return boards.find(board => board.designPlan?.conversationIds.includes(threadId));
}
export function nodeText(node: JSONContent): string { return node.text ?? (node.content ?? []).map(nodeText).join(''); }
export function decisionSection(board: ResearchBoard, id: string) {
  const blocks = board.document?.content ?? [], anchor = `Design direction · ${id}`;
  if (blocks.filter(block => block.type === 'heading' && nodeText(block) === anchor).length !== 1) return [];
  const start = blocks.findIndex(block => block.type === 'heading' && nodeText(block) === anchor);
  if (start < 0) return [];
  let end = start + 1;
  while (end < blocks.length && !(blocks[end].type === 'heading' && (blocks[end].attrs?.level ?? 1) <= 2)) end++;
  return blocks.slice(start, end);
}
export async function decisionRevision(board: ResearchBoard, id: string) {
  const section = decisionSection(board, id);
  if (!section.length) return null;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(section.map(canonicalNode))));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
// Tiptap materializes default attributes on the first manual edit. They do not
// change a decision, and must not invalidate unrelated approvals.
function canonicalNode(node: JSONContent): unknown {
  const attrs = Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([key, value]) => value != null && !(node.type === 'link' && ['target', 'rel', 'class'].includes(key))).sort(([a], [b]) => a.localeCompare(b)));
  return { type: node.type, ...(node.text !== undefined ? { text: node.text } : {}), ...(Object.keys(attrs).length ? { attrs } : {}), ...(node.content?.length ? { content: node.content.map(canonicalNode) } : {}), ...(node.marks?.length ? { marks: node.marks.map(canonicalNode) } : {}) };
}
function sourceUrl(value: unknown) {
  const url = new URL(text(value, 2000));
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Use a public source URL.');
  return url.href;
}
export function parseOptions(value: unknown, board: ResearchBoard): DirectionOption[] {
  const options = items(value, 4).map(raw => {
    const item = record(raw), id = text(item.id, 60);
    if (!/^[\w-]+$/.test(id)) throw new Error('Use a simple unique option ID.');
    const imageElementId = item.imageElementId == null ? null : text(item.imageElementId, 100);
    const source = sourceUrl(item.sourceUrl);
    if (imageElementId && !board.canvas?.elements.some(element => element.id === imageElementId && element.type === 'image' && !element.isDeleted && element.customData?.imageSource?.sourceUrl === source)) throw new Error('Import the reference image with research_import_image and its matching source page before using it in a card.');
    return { id, title: text(item.title, 100), reference: text(item.reference, 100), description: text(item.description, 400), sourceUrl: source, imageElementId };
  });
  if (options.length < 2 || new Set(options.map(option => option.id)).size !== options.length) throw new Error('Provide 2–4 distinct options.');
  return options;
}
export async function proposeDirections(board: ResearchBoard, args: Record<string, unknown>, origin: { turnId?: string; toolCallId?: string; anchorItemId?: string } = {}) {
  const options = parseOptions(args.options, board), id = String(board.designPlan!.decisions.length + 1);
  const title = text(args.title, 160);
  const blocks = documentBlocks([
    { type: 'heading', level: 2, text: `Design direction · ${id}` },
    { type: 'paragraph', text: title },
    ...options.flatMap(option => [{ type: 'heading', level: 3, text: option.title }, { type: 'paragraph', text: `Inspired by ${option.reference}`, url: option.sourceUrl }, { type: 'paragraph', text: option.description }]),
  ]);
  const next = { ...board, document: { type: 'doc', content: [...(board.document?.content ?? []), ...blocks] } };
  const decision: DirectionDecision = { id, title, options, revision: (await decisionRevision(next, id))!, ...origin };
  next.designPlan = { ...board.designPlan!, decisions: [...board.designPlan!.decisions, decision] };
  return next;
}
export async function approveDirection(board: ResearchBoard, id: string, revision: string, optionId: string, notes: string) {
  const decision = board.designPlan?.decisions.find(item => item.id === id);
  if (!decision || decision !== board.designPlan!.decisions.slice(-1)[0] || decision.revision !== revision || await decisionRevision(board, id) !== revision) throw new Error('This direction changed. Ask Design AI to refresh the choices before approving.');
  const option = decision.options.find(item => item.id === optionId);
  if (!option) throw new Error('Select a direction first.');
  text(notes, 2000);
  if (decision.approval) throw new Error('This direction has already been approved.');
  const section = decisionSection(board, id), content = [...board.document!.content!];
  const index = content.indexOf(section[section.length - 1]) + 1;
  content.splice(index, 0, ...documentBlocks([{ type: 'paragraph', text: `Selected direction: ${option.title}` }, { type: 'paragraph', text: `Custom preferences: ${notes.trim() || 'None'}` }]));
  const next = { ...board, document: { ...board.document!, content } };
  const approvedRevision = (await decisionRevision(next, id))!;
  next.designPlan = { ...board.designPlan!, decisions: board.designPlan!.decisions.map(item => item.id === id ? { ...item, approval: { revision: approvedRevision, optionId, notes, approvedAt: new Date().toISOString() } } : item) };
  return next;
}
export function referenceImage(board: ResearchBoard, option: DirectionOption) {
  const element = board.canvas?.elements.find(item => item.id === option.imageElementId && item.type === 'image' && !item.isDeleted);
  if (!element || element.type !== 'image' || !element.fileId) return undefined;
  const url = board.canvas?.files[element.fileId]?.dataURL;
  return url && /^data:image\/(png|jpeg|webp|gif);base64,/.test(url) ? url : undefined;
}
