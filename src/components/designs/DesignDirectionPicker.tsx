import { useEffect, useId, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Circle, ImageIcon } from 'lucide-react';
import type { ResearchBoard } from '../../services/research';
import { decisionRevision, referenceImage, type DirectionDecision } from '../../services/designAI/direction';
import './DesignDirectionPicker.css';

import type { ModelChoice } from '../../services/designAI/modelChoice';

export type DesignDirectionUI = { modelQuestions?: ModelChoice[]; boards: ResearchBoard[]; waiting: string[]; openBoard: (id: string) => void; approve: (boardId: string, decisionId: string, revision: string, optionId: string, notes: string) => Promise<string | null> };
export default function DesignDirectionPicker({ state, board, decisions, busy, onSend, onOpenSource }: { state: DesignDirectionUI; board: ResearchBoard; decisions: DirectionDecision[]; busy: boolean; onSend: (message: string) => Promise<boolean>; onOpenSource?: (url: string) => void }) {
  return <div className="design-direction-plan">
    {decisions.map(decision => <DirectionChoice key={decision.id} board={board} decision={decision} busy={busy && !state.waiting.includes(`${board.id}:${decision.id}`)} approve={state.approve} onSend={onSend} onOpenSource={onOpenSource} />)}
  </div>;
}
function DirectionChoice({ board, decision, busy, approve, onSend, onOpenSource }: { board: ResearchBoard; decision: DirectionDecision; busy: boolean; approve: DesignDirectionUI['approve']; onSend: (message: string) => Promise<boolean>; onOpenSource?: (url: string) => void }) {
  const [selected, setSelected] = useState(decision.approval?.optionId ?? '');
  const [notes, setNotes] = useState(decision.approval?.notes ?? '');
  const [revision, setRevision] = useState<string | null>();
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const optionsId = useId();
  const [disclosure, setDisclosure] = useState<{ settled: boolean; expanded: boolean }>();
  useEffect(() => { let live = true; setRevision(undefined); void decisionRevision(board, decision.id).then(value => { if (live) setRevision(value); }); return () => { live = false; }; }, [board, decision.id]);
  const superseded = board.designPlan?.decisions.slice(-1)[0]?.id !== decision.id;
  const settled = !!decision.approval || superseded;
  const expanded = disclosure?.settled === settled ? disclosure.expanded : !settled;
  const stale = revision !== undefined && revision !== (decision.approval?.revision ?? decision.revision);
  const selectedId = decision.approval?.optionId ?? selected;
  const disabled = superseded || busy || saving || revision === undefined || stale || !!decision.approval;
  async function submit() {
    setSaving(true); setError('');
    try {
      const message = confirmation || await approve(board.id, decision.id, decision.revision, selected, notes);
      if (message === null) return;
      setConfirmation(message);
      if (!await onSend(message)) { setError('Your choice is saved. Retry to continue the conversation.'); return; }
      setConfirmation('');
    } catch (cause) { setError(String(cause)); }
    finally { setSaving(false); }
  }
  return <section className="design-direction-picker" aria-label="Choose your design direction">
    <div className="design-direction-header">
      <h3>{decision.title}</h3>
      <button type="button" className="design-direction-toggle" aria-label={expanded ? 'Collapse design directions' : 'Expand design directions'} title={expanded ? 'Collapse' : 'Expand'} aria-expanded={expanded} aria-controls={optionsId} onClick={() => setDisclosure({ settled, expanded: !expanded })}>{expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}</button>
    </div>
    <p className="design-direction-caption">{decision.approval ? `Selected: ${decision.options.find(option => option.id === decision.approval?.optionId)?.title ?? 'Your direction'}` : "Choose a reference direction, or combine what you like below."}</p>
    <div id={optionsId} hidden={!expanded}>
    <div role="radiogroup" aria-label="Design references" className="design-direction-options">
      {decision.options.map(option => {
        const image = referenceImage(board, option);
        return <div key={option.id} className={`design-direction-option${selectedId === option.id ? ' is-selected' : ''}`}>
          <label>
            <input type="radio" aria-label={option.title} name={`direction-${decision.id}`} value={option.id} checked={selectedId === option.id} disabled={disabled} onChange={() => setSelected(option.id)} />
            {image ? <img src={image} alt={`${option.reference} interface reference`} /> : <span className="design-direction-no-image"><ImageIcon aria-hidden="true" /><small>Preview unavailable</small></span>}
            <span className="design-direction-copy"><strong>{option.title}</strong><span>Inspired by {option.reference}</span><span>{option.description}</span></span>
            {selectedId === option.id ? <CheckCircle2 className="design-direction-check" aria-hidden="true" /> : <Circle className="design-direction-check" aria-hidden="true" />}
          </label>
          <button type="button" className="agent-text-button design-direction-source" onClick={() => onOpenSource?.(option.sourceUrl)}>View reference</button>
        </div>;
      })}
    </div>
    <label className="design-direction-customize">Customize your direction<textarea aria-label="Customize your direction" placeholder="What would you like to combine or change?" maxLength={2000} value={decision.approval?.notes ?? notes} disabled={disabled} onChange={event => setNotes(event.target.value)} /></label>
    </div>
    {stale && <p role="status">This decision was edited in the board. Ask Design AI to refresh the choices before approving again.</p>}
    {superseded && <p role="status">Replaced by a newer set of directions.</p>}
    {error && <p role="alert">{error}</p>}
    {!superseded && ((expanded && !decision.approval) || confirmation) && <button type="button" className="design-direction-continue" disabled={busy || saving || stale || !selectedId || revision === undefined} onClick={() => void submit()}>{saving ? 'Saving…' : confirmation ? 'Retry continue' : 'Continue with this direction'}<ArrowRight size={16} /></button>}
  </section>;
}
