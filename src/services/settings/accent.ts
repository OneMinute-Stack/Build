export const accentPresets = {
  Default: "#4fd1a1",
  Blue: "#62a8ff",
  Violet: "#b19aff",
  Pink: "#f58bc2",
  Coral: "#ff8675",
  Amber: "#ffb64c",
  Green: "#85d66c",
  Gray: "#b1b7c1",
};

// Keep the chosen color unless it would disappear against the theme's surfaces.
export function readableAccent(hex: string, light: boolean) {
  const rgb = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const target = light ? 0 : 255;
  for (let step = 0; step <= 20; step++) {
    const mixed = rgb.map(channel => Math.round(channel + (target - channel) * step / 20));
    const [r, g, b] = mixed.map(channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (light ? luminance <= 0.13 : luminance >= 0.27) {
      return "#" + mixed.map(channel => channel.toString(16).padStart(2, "0")).join("");
    }
  }
  return hex;
}
