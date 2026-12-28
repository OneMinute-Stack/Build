export function expandHex(hex: string) {
  return /^#[\da-f]{3}$/i.test(hex) ? "#" + [...hex.slice(1)].map(character => character.repeat(2)).join("") : hex;
}
export function hsvToHex(h: number, s: number, v: number) {
  const channel = (offset: number) => {
    const k = (offset + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}
export function hexToHsv(hex: string) {
  hex = expandHex(hex);
  const color = /^#[\da-f]{6}$/i.test(hex) ? hex : "#171717";
  const [r, g, b] = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const hue = !delta ? 0 : max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: hue * 60, s: max ? delta / max : 0, v: max };
}
