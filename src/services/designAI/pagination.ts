import { integer } from '../researchAI/artifacts';

const encoder = new TextEncoder();
export const maxCanvasBytes = 12_000;
const size = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

function pagination(offset: number, limit: number, returned: number, total: number) {
  const hasMore = offset + returned < total;
  return { offset, limit, returned, total, hasMore, nextOffset: hasMore ? offset + returned : null };
}

export function pageRange(args: Record<string, unknown>) {
  const offset = integer(args.offset), limit = Math.min(integer(args.limit, 20), 50);
  if (!limit) throw new Error('Use a positive page limit.');
  return { offset, limit };
}

// Count matches without materializing their properties or measuring off-page DOM nodes.
export function canvasPage<T>(base: object, key: string, items: Iterable<T>, args: Record<string, unknown>, describe: (item: T) => unknown) {
  const { offset, limit } = pageRange(args);
  const rows: unknown[] = [];
  let total = 0, remaining = maxCanvasBytes - size(base) - 256;
  if (remaining <= 0) throw new Error('Canvas metadata exceeds the page budget.');
  for (const item of items) {
    if (total++ < offset || rows.length >= limit || remaining <= 0) continue;
    const row = describe(item);
    remaining -= size(row) + 1;
    if (remaining >= 0) rows.push(row);
    else if (!rows.length) throw new Error('Item exceeds the page budget. Inspect its nodeId with selected fields.');
  }
  return { ...base, [key]: rows, pagination: pagination(offset, limit, rows.length, total) };
}

// A single SVG, timeline or model can itself exceed the transport budget.
// Keep the envelope valid JSON and let callers recover every character.
export function canvasDetail(base: object, detail: object, args: Record<string, unknown>) {
  const offset = integer(args.offset, 0, Number.MAX_SAFE_INTEGER);
  const result = { ...base, ...detail, pagination: pagination(0, 1, 1, 1) };
  if (size(result) <= maxCanvasBytes) return result;
  const json = JSON.stringify(detail);
  const limit = 1600; // Even six-byte JSON escapes fit with the identity and paging metadata.
  let end = offset + limit;
  if (/[\uD800-\uDBFF]/.test(json.charAt(end - 1))) end--;
  const jsonChunk = json.slice(offset, end);
  return { ...base, jsonChunk, pagination: pagination(offset, limit, jsonChunk.length, json.length),
    instruction: 'Repeat the same request with offset=nextOffset. Concatenate jsonChunk strings in order and parse once, or request fewer node fields.' };
}
