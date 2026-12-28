import { choices, defaults, matchInterfaceFontSize, monoFonts, type Preferences } from "./preferences.ts";

const systemMono = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

function fontStack(font: string, fallback: string) {
  return font === defaults.font ? fallback : `"${font}", ${fallback}`;
}

export function resolveCodeFontSize({ codeFontSize, fontSize }: Pick<Preferences, "codeFontSize" | "fontSize">) {
  return codeFontSize === matchInterfaceFontSize ? fontSize : codeFontSize;
}

export function terminalTypography({ font, fontSize }: Pick<Preferences, "font" | "fontSize">) {
  // Terminal cells require a fixed-width face for alignment.
  return { fontSize, fontFamily: monoFonts.includes(font) ? fontStack(font, systemMono) : systemMono };
}

// A missing local family resolves to different widths with these two fallbacks.
// Probe only the families in Settings, without requesting device font access.
export function availableFonts() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return choices.font;
  return choices.font.filter(font => {
    if (font === defaults.font) return true;
    const width = (fallback: string) => {
      context.font = "32px " + fontStack(font, fallback);
      return context.measureText("Wi01Myl.").width;
    };
    return width("serif") === width("monospace");
  });
}
