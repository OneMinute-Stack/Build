export type GradientStop = { color: string; offset: number };
export type DesignGradient =
  | { angle: number; start: string; end: string; type?: never; stops?: never }
  | { type: 'linear'; angle: number; stops: GradientStop[] }
  | { type: 'radial'; centerX: number; centerY: number; radius: number; stops: GradientStop[] };
const colorPattern = /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i;
export function validateGradient(value: unknown): asserts value is DesignGradient {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Gradient must be an object.');
  const g = value as Record<string, unknown>;
  const number = (key: string, min: number, max: number) => { if (typeof g[key] !== 'number' || !Number.isFinite(g[key]) || g[key] < min || g[key] > max) throw new Error(`Gradient ${key} must be between ${min} and ${max}.`); };
  if (g.type === undefined) {
    number('angle', 0, 360);
    if (typeof g.start !== 'string' || !colorPattern.test(g.start) || typeof g.end !== 'string' || !colorPattern.test(g.end)) throw new Error('Gradient start and end must be hex colors.');
    return;
  }
  if (g.type === 'linear') number('angle', 0, 360);
  else if (g.type === 'radial') { number('centerX', 0, 1); number('centerY', 0, 1); number('radius', 0.01, 2); }
  else throw new Error('Gradient type must be linear or radial.');
  if (!Array.isArray(g.stops) || g.stops.length < 2 || g.stops.length > 16) throw new Error('Use 2–16 gradient stops.');
  let last = -1;
  for (const stop of g.stops) {
    if (!stop || typeof stop.color !== 'string' || !colorPattern.test(stop.color) || typeof stop.offset !== 'number' || !Number.isFinite(stop.offset) || stop.offset < last || stop.offset < 0 || stop.offset > 1) throw new Error('Gradient stops require hex colors and ordered offsets from 0 to 1.');
    last = stop.offset;
  }
}
export function gradientStops(g: DesignGradient): GradientStop[] {
  return g.stops ?? [{ color: g.start, offset: 0 }, { color: g.end, offset: 1 }];
}
export function gradientCss(g: DesignGradient) {
  const stops = gradientStops(g).map(stop => `${stop.color} ${stop.offset * 100}%`).join(', ');
  return g.type === 'radial' ? `radial-gradient(ellipse ${g.radius * 100}% ${g.radius * 100}% at ${g.centerX * 100}% ${g.centerY * 100}%, ${stops})` : `linear-gradient(${g.angle}deg, ${stops})`;
}
/** CSS angle endpoints expressed in SVG object-bounding-box coordinates. */
export function gradientVector(angle: number, width: number, height: number) {
  const dx = Math.sin(angle * Math.PI / 180), dy = -Math.cos(angle * Math.PI / 180);
  const length = Math.abs(width * dx) + Math.abs(height * dy);
  return { x1: .5 - dx * length / width / 2, y1: .5 - dy * length / height / 2, x2: .5 + dx * length / width / 2, y2: .5 + dy * length / height / 2 };
}
