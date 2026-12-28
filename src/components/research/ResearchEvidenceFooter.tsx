import type { ResearchSource } from '../../services/chat/native';
import type { EvidenceFooter } from '../../services/researchAI/evidence';

export default function ResearchEvidenceFooter({ evidence, onOpenSource }: { evidence: EvidenceFooter; onOpenSource: (source: ResearchSource) => void }) {
  if (!evidence.sources.length) return null;
  const savedOnly = evidence.sources.every(source => source.origin === 'saved');
  const links = <ul>{evidence.sources.map(source => <li key={`${source.url}:${source.passage ?? ""}`}>
    <a href={source.url} title={source.passage ? `${source.title}\n${source.passage}` : source.title} onClick={event => { event.preventDefault(); onOpenSource(source); }}>{evidence.sources.length > 3 ? source.title : new URL(source.url).hostname.replace(/^www\./, '')}</a>
    {source.origin === 'saved' && !savedOnly && <small> (saved)</small>}
  </li>)}</ul>;
  if (evidence.sources.length > 3) return <aside className="research-evidence-footer" aria-label="Research evidence"><details><summary>{savedOnly ? 'Saved research sources' : 'Research sources'} ({evidence.sources.length})</summary>{links}</details></aside>;
  return <aside className="research-evidence-footer" aria-label="Research evidence">
    <span>{savedOnly ? 'Sources from saved research:' : 'Sources retrieved during research:'}</span>
    {links}
  </aside>;
}
