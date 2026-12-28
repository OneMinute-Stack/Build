import { useState } from 'react';
import type { DesignNode } from '../../services/designs/model';
import { timelineEasings, validateTimeline, type DesignTimeline, type TimelineKeyframe } from '../../services/designs/timeline';

function Numeric({ label, value, min, max, step = 1, disabled, onChange }: { label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onChange: (value: number) => boolean }) {
  return <label>{label}<input aria-label={label} type="number" key={value} defaultValue={value} min={min} max={max} step={step} disabled={disabled} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={event => {
    const next = event.currentTarget.valueAsNumber;
    if (!Number.isFinite(next) || next < min || next > max || !onChange(next)) event.currentTarget.value = String(value);
  }} /></label>;
}

export default function DesignTimelineInspector({ node, targets, onChange }: { node: DesignNode; targets: DesignNode[]; onChange: (timeline: DesignTimeline | null) => boolean }) {
  const [error, setError] = useState('');
  const timeline = node.timeline;
  function commit(next: DesignTimeline) {
    try { validateTimeline(next); const result = onChange(next); setError(result ? '' : 'Could not save the timeline.'); return result; }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return false; }
  }
  function patch(patch: Partial<DesignTimeline>) { return commit({ ...timeline!, ...patch }); }
  function track(index: number, patch: Partial<DesignTimeline['tracks'][number]>) { return patchTracks(timeline!.tracks.map((entry, i) => i === index ? { ...entry, ...patch } : entry)); }
  function patchTracks(tracks: DesignTimeline['tracks']) { return patch({ tracks }); }
  function frame(t: number, f: number, patch: Partial<TimelineKeyframe>) { return track(t, { keyframes: timeline!.tracks[t].keyframes.map((entry, i) => i === f ? { ...entry, ...patch } : entry) }); }
  return <section><h3>Click / tap animation</h3>{!timeline ? <button onClick={() => commit({ trigger: 'click', duration: 1000, iterations: 1, playback: 'restart', tracks: [{ targetId: node.id, keyframes: [{ offset: 0, scale: 1 }, { offset: 0.5, scale: 1.1, easing: 'ease-in-out' }, { offset: 1, scale: 1 }] }] })}>Add timeline</button> : <>
    <p className="design-muted">Click or tap this layer to play. Enter or Space also works. Double-click or use Layers to edit it; Esc resets playback.</p>
    <Numeric label="Cycle duration (seconds)" value={timeline.duration / 1000} min={0.001} max={600} step={0.1} onChange={seconds => patch({ duration: seconds * 1000 })} />
    <label><input type="checkbox" checked={timeline.iterations === 'infinite'} onChange={event => patch({ iterations: event.target.checked ? 'infinite' : 1 })} />Repeat forever</label>
    {timeline.iterations !== 'infinite' && <Numeric label="Cycles" value={timeline.iterations} min={1} max={1000} onChange={iterations => patch({ iterations })} />}
    <label>On activation<select aria-label="Timeline playback" value={timeline.playback} onChange={event => patch({ playback: event.target.value as DesignTimeline['playback'] })}><option value="restart">Restart</option><option value="toggle">Play / pause / resume</option></select></label>
    {timeline.tracks.map((entry, t) => <details className="inspector-details" key={t}><summary>Track {t + 1} · {targets.find(target => target.id === entry.targetId)?.name ?? 'Missing target'}</summary>
      <label>Target<select aria-label={`Track ${t + 1} target`} value={entry.targetId} onChange={event => track(t, { targetId: event.target.value })}>
        {!targets.some(target => target.id === entry.targetId) && <option value={entry.targetId}>Missing target</option>}
        {targets.map(target => <option key={target.id} value={target.id} disabled={timeline.tracks.some((other, i) => i !== t && other.targetId === target.id)}>{target.name}</option>)}
      </select></label>
      {entry.keyframes.map((keyframe, f) => <details className="inspector-details" key={f}><summary>Keyframe {f + 1} · {Math.round(keyframe.offset * timeline.duration) / 1000}s</summary>
        <Numeric label={`Keyframe ${f + 1} time (%)`} value={keyframe.offset * 100} min={0} max={100} step={0.1} disabled={f === 0 || f === entry.keyframes.length - 1} onChange={offset => frame(t, f, { offset: offset / 100 })} />
        <div className="inspector-pair">{(['x', 'y', 'scale', 'rotate', 'opacity'] as const).map(key => <Numeric key={key} label={`${key === 'rotate' ? 'Rotation (°)' : key === 'opacity' ? 'Opacity' : key === 'scale' ? 'Scale' : `${key.toUpperCase()} offset`}`} value={keyframe[key] ?? (key === 'scale' || key === 'opacity' ? 1 : 0)} min={key === 'scale' ? 0.01 : key === 'opacity' ? 0 : -10000} max={key === 'scale' ? 100 : key === 'opacity' ? 1 : 10000} step={key === 'scale' || key === 'opacity' ? 0.01 : 1} onChange={value => frame(t, f, { [key]: value })} />)}</div>
        <label>Easing<select aria-label={`Keyframe ${f + 1} easing`} value={keyframe.easing ?? 'linear'} onChange={event => frame(t, f, { easing: event.target.value as TimelineKeyframe['easing'] })}>{timelineEasings.map(easing => <option key={easing}>{easing}</option>)}</select></label>
        {f > 0 && f < entry.keyframes.length - 1 && <button onClick={() => track(t, { keyframes: entry.keyframes.filter((_, i) => i !== f) })}>Remove keyframe {f + 1}</button>}
        {f < entry.keyframes.length - 1 && entry.keyframes.length < 60 && <button onClick={() => { const frames = [...entry.keyframes]; frames.splice(f + 1, 0, { ...keyframe, offset: (keyframe.offset + frames[f + 1].offset) / 2 }); track(t, { keyframes: frames }); }}>Insert keyframe after {f + 1}</button>}
      </details>)}
      {timeline.tracks.length > 1 && <button onClick={() => patchTracks(timeline.tracks.filter((_, i) => i !== t))}>Remove track {t + 1}</button>}
    </details>)}
    <button disabled={timeline.tracks.length >= 64 || targets.every(target => timeline.tracks.some(track => track.targetId === target.id))} onClick={() => { const target = targets.find(target => !timeline.tracks.some(track => track.targetId === target.id)); if (target) patchTracks([...timeline.tracks, { targetId: target.id, keyframes: [{ offset: 0, scale: 1 }, { offset: 1, scale: 1.1 }] }]); }}>Add target track</button>
    <button onClick={() => { onChange(null); setError(''); }}>Remove timeline</button>
  </>}{error && <p role="alert">{error}</p>}</section>;
}
