import type { AgentItem, ResearchSource } from '../chat/native';

function source(url: unknown, title: unknown, origin: ResearchSource['origin'], passage?: unknown): ResearchSource | null {
  if (typeof url !== 'string' || url.length > 4000) return null;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    // Discard unverified native text directives, preserving the page's anchor.
    parsed.hash = parsed.hash.split(':~:')[0];
    return { url: parsed.href, title: typeof title === 'string' && title.trim() ? title.slice(0, 200) : parsed.hostname, origin,
      ...(typeof passage === 'string' && passage.trim() && passage.length <= 1000 ? { passage } : {}) };
  } catch { return null; }
}
// Read source metadata from tool results only. Answer text and tool arguments are
// not proof that a source was retrieved successfully.
export function researchSources(item: Record<string, any>): ResearchSource[] {
  if (item.success === false || ['failed', 'error', 'interrupted', 'inProgress', 'running'].includes(item.status)) return [];
  const sources: ResearchSource[] = [];
  const add = (url: unknown, title: unknown, origin: ResearchSource['origin'], passage?: unknown) => {
    const next = source(url, title, origin, passage);
    if (next && !sources.some(value => value.url === next.url && value.passage === next.passage) && sources.length < 30) sources.push(next);
  };
  if (item.type === 'webSearch') {
    // The standalone search protocol deliberately leaves results as opaque JSON.
    // Only recognize explicit URL/title fields, never URLs buried in arbitrary text.
    const visit = (value: any, depth = 0) => {
      if (!value || depth > 5 || sources.length >= 30) return;
      if (Array.isArray(value)) { value.slice(0, 50).forEach(child => visit(child, depth + 1)); return; }
      if (typeof value !== 'object') return;
      add(value.url, value.title, 'web');
      for (const key of ['results', 'sources', 'citations', 'items']) visit(value[key], depth + 1);
    };
    visit(item.results);
    if (['openPage', 'findInPage'].includes(item.action?.type)) add(item.action.url, undefined, 'web');
  }
  if (item.type === 'dynamicToolCall' && ['research_find_evidence', 'research_save_evidence', 'research_youtube_transcript'].includes(item.tool) && item.success === true) {
    for (const content of item.contentItems ?? []) {
      if (typeof content.text !== 'string' || content.text.length > 100_000) continue;
      try {
        const result = JSON.parse(content.text);
        if (item.tool === 'research_youtube_transcript' && Array.isArray(result.segments) && result.segments.length) {
          add(result.url, result.title, result.cached ? 'saved' : 'web');
        }
        for (const match of result.matches ?? []) {
          for (const saved of match.evidence?.sources ?? []) add(saved.url, saved.title, 'saved', saved.passage);
        }
        if (item.tool === 'research_save_evidence' && result.saved === true) {
          for (const saved of result.sources ?? []) add(saved.url, saved.title, 'web', saved.passage);
        }
      } catch { /* Unstructured tool output provides no trustworthy source metadata. */ }
    }
  }
  return sources;
}

export type EvidenceFooter = { sources: ResearchSource[]; searched: boolean; failed: boolean };
const sameSource = (a: ResearchSource, b: ResearchSource) => a.url === b.url && a.title === b.title && a.origin === b.origin && a.passage === b.passage;
const sameFooter = (a: EvidenceFooter, b: EvidenceFooter) => a.searched === b.searched && a.failed === b.failed
  && a.sources.length === b.sources.length && a.sources.every((value, index) => sameSource(value, b.sources[index]));
/** An unchanged footer keeps its `previous` object, so its answer is not drawn again. */
export function researchFooters(items: AgentItem[], previous?: Map<string, EvidenceFooter>): Map<string, EvidenceFooter> {
  const turns = new Map<string, { final?: AgentItem; evidence: EvidenceFooter }>();
  let fallback = 'initial';
  for (const item of items) {
    if (item.kind === 'user') fallback = item.turnId ?? item.id;
    const key = item.turnId ?? fallback;
    let turn = turns.get(key);
    if (!turn) { turn = { evidence: { sources: [], searched: false, failed: false } }; turns.set(key, turn); }
    if (item.kind === 'assistant' && item.text && item.phase !== 'commentary') turn.final = item;
    if (item.kind !== 'activity') continue;
    const failed = ['failed', 'error', 'interrupted', 'declined'].includes(item.status ?? '');
    turn.evidence.failed ||= failed;
    if (failed || ['running', 'inProgress'].includes(item.status ?? '')) continue;
    turn.evidence.searched ||= !!item.webSearch;
    for (const next of item.sources ?? []) {
      if (!next.passage && turn.evidence.sources.some(value => value.url === next.url && value.passage)) continue;
      const existing = turn.evidence.sources.findIndex(value => value.url === next.url && (!value.passage || value.passage === next.passage));
      if (existing < 0) turn.evidence.sources.push(next);
      else if (next.passage || next.origin === 'web') turn.evidence.sources[existing] = { ...next, passage: next.passage ?? turn.evidence.sources[existing].passage };
    }
  }
  return new Map([...turns.values()].filter(turn => turn.final).map(turn => {
    const cited = turn.evidence.sources.filter(source => turn.final!.text.includes(source.url));
    const footer = { ...turn.evidence, sources: cited.length ? cited : turn.evidence.sources };
    const known = previous?.get(turn.final!.id);
    return [turn.final!.id, known && sameFooter(known, footer) ? known : footer];
  }));
}

export function researchCitation(url: string, sources: ResearchSource[]): ResearchSource {
  const clean = source(url, undefined, 'web');
  if (!clean) return { url, title: url, origin: 'web' };
  const matches = sources.filter(value => value.url === clean.url);
  const passages = [...new Set(matches.map(value => value.passage).filter(Boolean))];
  // Several excerpts from one page cannot safely be assigned to an inline link.
  return { ...clean, title: matches[0]?.title ?? clean.title, passage: passages.length === 1 ? passages[0] : undefined };
}

export function mergeResearchActivity(items: AgentItem[], item: AgentItem, assistantCount = Infinity): AgentItem[] {
  const index = items.findIndex(value => value.id === item.id);
  if (index >= 0) return items.map((value, i) => i === index ? { ...item, breakAfter: value.breakAfter || item.breakAfter } : value);
  // Archive-backed activity may arrive just after the final answer or a resume.
  const before = items.findIndex(value => {
    if (value.turnId !== item.turnId || value.kind !== 'assistant') return false;
    return value.phase !== 'commentary' || assistantCount-- === 0;
  });
  return before < 0 ? [...items, item] : [...items.slice(0, before), item, ...items.slice(before)];
}
