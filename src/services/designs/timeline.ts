export const timelineEasings = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export type TimelineKeyframe = { offset: number; x?: number; y?: number; scale?: number; rotate?: number; opacity?: number; easing?: typeof timelineEasings[number] };
export type DesignTimeline = {
  trigger: 'click' | 'tap';
  duration: number;
  iterations: number | 'infinite';
  playback: 'restart' | 'toggle';
  tracks: { targetId: string; keyframes: TimelineKeyframe[] }[];
};

export function validateTimeline(value: unknown): asserts value is DesignTimeline {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid animation timeline.');
  const timeline = value as DesignTimeline;
  if (Object.keys(timeline).some(key => !['trigger', 'duration', 'iterations', 'playback', 'tracks'].includes(key)) || !['click', 'tap'].includes(timeline.trigger) || !['restart', 'toggle'].includes(timeline.playback)) throw new Error('Use a click/tap timeline with restart or toggle playback.');
  if (!Number.isFinite(timeline.duration) || timeline.duration < 1 || timeline.duration > 600000) throw new Error('Timeline duration must be 1–600000 milliseconds.');
  if (timeline.iterations !== 'infinite' && (!Number.isInteger(timeline.iterations) || timeline.iterations < 1 || timeline.iterations > 1000)) throw new Error('Timeline iterations must be 1–1000 or infinite.');
  if (!Array.isArray(timeline.tracks) || !timeline.tracks.length || timeline.tracks.length > 64) throw new Error('Timelines require 1–64 target tracks.');
  const targets = new Set<string>();
  for (const track of timeline.tracks) {
    if (!track || typeof track !== 'object' || Object.keys(track).some(key => !['targetId', 'keyframes'].includes(key)) || typeof track.targetId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(track.targetId) || targets.has(track.targetId)) throw new Error('Use unique valid timeline targets.');
    targets.add(track.targetId);
    if (!Array.isArray(track.keyframes) || track.keyframes.length < 2 || track.keyframes.length > 60) throw new Error('Tracks require 2–60 keyframes.');
    let previous = -1;
    for (const frame of track.keyframes) {
      if (!frame || typeof frame !== 'object' || Object.keys(frame).some(key => !['offset', 'x', 'y', 'scale', 'rotate', 'opacity', 'easing'].includes(key))) throw new Error('Unsupported animation keyframe property.');
      if (!Number.isFinite(frame.offset) || frame.offset <= previous || frame.offset > 1 || frame.offset < 0) throw new Error('Keyframe offsets must increase from 0 to 1.');
      previous = frame.offset;
      for (const key of ['x', 'y', 'scale', 'rotate', 'opacity'] as const) {
        const number = frame[key];
        const min = key === 'opacity' ? 0 : key === 'scale' ? 0.01 : -10000;
        const max = key === 'opacity' ? 1 : key === 'scale' ? 100 : 10000;
        if (number !== undefined && (!Number.isFinite(number) || number < min || number > max)) throw new Error(`Invalid animation ${key}.`);
      }
      if (!['x', 'y', 'scale', 'rotate', 'opacity'].some(key => key in frame)) throw new Error('Keyframes need an animated property.');
      if (frame.easing !== undefined && !timelineEasings.includes(frame.easing)) throw new Error('Unsupported animation easing.');
    }
    if (track.keyframes[0].offset !== 0 || track.keyframes[track.keyframes.length - 1].offset !== 1) throw new Error('Tracks must start at offset 0 and finish at offset 1.');
  }
}

export function timelineKeyframes(frames: TimelineKeyframe[]): Keyframe[] {
  const transforms = frames.some(frame => ['x', 'y', 'scale', 'rotate'].some(key => key in frame));
  return frames.map(frame => ({ offset: frame.offset, easing: frame.easing ?? 'linear', ...(frame.opacity !== undefined ? { opacity: frame.opacity } : {}), ...(transforms ? { transform: `translate(${frame.x ?? 0}px, ${frame.y ?? 0}px) rotate(${frame.rotate ?? 0}deg) scale(${frame.scale ?? 1})` } : {}) }));
}

export function remapTimeline(timeline: DesignTimeline | undefined, idMap: Record<string, string>) {
  if (timeline) for (const track of timeline.tracks) track.targetId = idMap[track.targetId] ?? track.targetId;
}
