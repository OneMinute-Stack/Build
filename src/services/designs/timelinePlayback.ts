import { timelineKeyframes, validateTimeline, type DesignTimeline } from './timeline';

type Playback = { source: HTMLElement; targets: Set<string>; animations: Animation[] };
/** Browser-native animations are transient: preview never changes authored bounds or saved styles. */
export function createTimelinePlayer(root: HTMLElement) {
  const playing = new Map<string, Playback>();
  const find = (id: string) => root.querySelector<HTMLElement>(`[data-design-node="${CSS.escape(id)}"]`);
  function cancel(id: string) {
    const entry = playing.get(id);
    if (!entry) return;
    playing.delete(id);
    entry.animations.forEach(animation => animation.cancel());
    delete entry.source.dataset.timelineState;
  }
  function reset() { [...playing.keys()].forEach(cancel); }
  function play(id: string, timeline: DesignTimeline, reducedMotion: boolean) {
    validateTimeline(timeline);
    const source = find(id);
    if (!source) throw new Error('Animation trigger is not rendered.');
    const current = playing.get(id);
    if (timeline.playback === 'toggle' && current && current.animations.some(animation => animation.playState === 'running' || animation.playState === 'paused')) {
      const pause = current.animations.some(animation => animation.playState === 'running');
      current.animations.forEach(animation => pause ? animation.pause() : animation.play());
      source.dataset.timelineState = pause ? 'paused' : 'running';
      return;
    }
    const targets = timeline.tracks.map(track => {
      const element = find(track.targetId);
      if (!element) throw new Error(`Animation target ${track.targetId} is not rendered.`);
      return { track, element };
    });
    const targetIds = new Set(targets.map(({ track }) => track.targetId));
    for (const [key, entry] of playing) if (key === id || [...entry.targets].some(target => targetIds.has(target))) cancel(key);
    const animations: Animation[] = [];
    try {
      for (const { track, element } of targets) {
        const frames = timelineKeyframes(track.keyframes);
        animations.push(element.animate(reducedMotion ? [frames[frames.length - 1]] : frames, {
          duration: reducedMotion ? 0 : timeline.duration, iterations: reducedMotion ? 1 : timeline.iterations === 'infinite' ? Infinity : timeline.iterations, fill: 'forwards', easing: 'linear',
        }));
      }
    } catch (error) {
      animations.forEach(animation => { void animation.finished.catch(() => {}); animation.cancel(); });
      throw error;
    }
    const entry = { source, targets: targetIds, animations };
    playing.set(id, entry); source.dataset.timelineState = 'running';
    void Promise.all(animations.map(animation => animation.finished)).then(() => {
      if (playing.get(id) === entry) source.dataset.timelineState = 'finished';
    }).catch(() => { /* Cancellation is expected on reset, edits or restart. */ });
  }
  return { play, reset };
}
