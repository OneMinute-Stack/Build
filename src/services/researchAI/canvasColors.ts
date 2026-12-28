// Research uses Excalidraw's dark theme: invert(93%) hue-rotate(180deg).
// Tool colors describe what the user sees, rather than the inverted scene ink.
function rgb(value: unknown): number[] {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) throw new Error('Canvas color must be a six-digit hex color, such as #8ec5f4.');
  return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
}
function hex(channels: number[]) {
  return '#' + channels.map(channel => Math.round(Math.max(0, Math.min(1, channel)) * 255).toString(16).padStart(2, '0')).join('');
}
function rotate(channels: number[]) {
  const luminance = channels[0] * 0.213 + channels[1] * 0.715 + channels[2] * 0.072;
  return channels.map(channel => 2 * luminance - channel);
}
export function canvasInk(color: unknown): string {
  return hex(rotate(rgb(color)).map(channel => (0.93 - channel) / 0.86));
}
export function canvasDisplayColor(ink: string): string {
  if (!/^#[\da-f]{6}$/i.test(ink)) return ink;
  return hex(rotate(rgb(ink).map(channel => 0.93 - 0.86 * channel)));
}
