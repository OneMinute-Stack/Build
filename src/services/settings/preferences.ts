import { durations } from "./approvals.ts";
import { parseCodeColors } from "./codeColors.ts";
import { accentPresets } from "./accent.ts";

export const monoFonts = ["Menlo", "Monaco", "Consolas", "Courier New", "DejaVu Sans Mono", "Liberation Mono"];
export const choices = {
  startup: ["Last project", "Home"],
  theme: ["Dark", "Light", "System"],
  density: ["Comfortable", "Compact"],
  font: ["Build default", "Arial", "Helvetica Neue", "Segoe UI", "Verdana", "Georgia", "DejaVu Sans", "Liberation Sans", ...monoFonts],
  provider: ["Codex", "Claude Code"],
  effort: ["Default", "low", "medium", "high"],
  language: ["Automatic", "English", "Español", "Français", "Deutsch", "Português", "日本語", "한국어", "中文", "বাংলা", "ไทย"],
  fileAccess: ["Workspace", "Read only"],
  approvalDuration: durations.map(option => String(option.value)),
  install: ["Ask", "Decline"],
  network: ["Ask", "Decline"],
};
// Keep persisted levels stable. Level 1 is Build's 100%, rendered at 1.2× across the desktop UI.
export const uiZoom = { min: -4, max: 5, baseline: 1, step: 1.2 };
export function desktopScale(level: number) {
  return uiZoom.step ** level;
}
export const uiScaleOptions = Array.from({ length: uiZoom.max - uiZoom.min + 1 }, (_, index) => {
  const value = uiZoom.min + index;
  const scale = desktopScale(value) / desktopScale(uiZoom.baseline);
  return { value, label: Math.round(100 * scale) + "%" };
});

export const fontSizeOptions = Array.from({ length: 21 }, (_, index) => {
  const value = 10 + index;
  return { value, label: value + " px" };
});

// Older saves wrote 0 even when no code size was chosen. Let those use the new default.
export const matchInterfaceFontSize = -1;
export const codeFontSizeOptions = [{ value: matchInterfaceFontSize, label: "Match interface" }, ...fontSizeOptions];

export const codeFontWeightOptions = [
  "Thin", "Extra Light", "Light", "Regular", "Medium", "Semi Bold", "Bold", "Extra Bold", "Black",
].map((name, index) => {
  const value = (index + 1) * 100;
  return { value, label: name + " (" + value + ")" };
});

export const defaults = {
  startup: choices.startup[0], updates: true, language: choices.language[0],
  theme: choices.theme[0], accent: accentPresets.Default, codeColors: parseCodeColors(null), density: choices.density[0], zoom: uiZoom.baseline,
  font: choices.font[0], fontSize: 13, codeFontSize: 18, codeFontWeight: 400, tabSize: 2, formatOnSave: false, autoSave: false, wordWrap: false,
  provider: choices.provider[0], codexModel: "", claudeModel: "",
  plan: false, instructions: "", effort: choices.effort[0],
  approvalDuration: durations[0].value as typeof durations[number]["value"],
  fileAccess: choices.fileAccess[0], install: choices.install[0], network: choices.network[0],
  indexing: true, exclusions: "", rememberProjects: true, debug: false,
  saveKey: "Mod+S", closeKey: "Mod+W", settingsKey: "Mod+,", chatKey: "Mod+K",
};
export type Preferences = typeof defaults;
export const preferencesKey = "oms.ide.preferences.v1";
export function serializePreferences(values: Preferences) {
  return JSON.stringify({ ...values, accent: values.accent === defaults.accent ? undefined : values.accent, accentVersion: 2, shortcutVersion: 2 });
}
export function parsePreferences(raw: string | null): Preferences {
  const result = { ...defaults };
  let stored: Record<string, unknown>;
  try { stored = JSON.parse(raw ?? "null"); } catch { return result; }
  if (!stored || typeof stored !== "object") return result;
  for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
    const value = stored[key];
    if (key === "codeColors") {
      result.codeColors = parseCodeColors(value);
      continue;
    }
    if (typeof value !== typeof defaults[key]) continue;
    if (typeof value === "number") {
      if (!Number.isInteger(value)) continue;
      if (key === "zoom" && (value < uiZoom.min || value > uiZoom.max)) continue;
      if (key === "fontSize" && !fontSizeOptions.some(option => option.value === value)) continue;
      if (key === "codeFontSize" && !codeFontSizeOptions.some(option => option.value === value)) continue;
      if (key === "codeFontWeight" && !codeFontWeightOptions.some(option => option.value === value)) continue;
      if (key === "tabSize" && ![2,4,8].includes(value)) continue;
    }
    if (typeof value === "string") {
      if (key === "accent" && !/^#[\da-f]{6}$/i.test(value)) continue;
      // Providers can advertise additional levels. The model catalog validates
      // support before sending a turn, so a fallback never replaces this choice.
      if (key === "effort") {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value)) continue;
      } else if (key in choices && !choices[key as keyof typeof choices].includes(value)) continue;
      if (key.endsWith("Key") && !/^Mod\+(Shift\+)?(Alt\+)?[A-Z0-9,./;]$/.test(value)) continue;
      if (value.length > 4000) continue;
    }
    Object.assign(result, { [key]: value });
  }
  // Older saves always included the brand color, even when it wasn't customized.
  if (stored.accentVersion === undefined && result.accent === "#07e17b") result.accent = defaults.accent;
  // Older saves included the default even when the user never edited shortcuts.
  if (stored.shortcutVersion === undefined) {
    const previousChatKey = "Mod+Shift+B";
    const taken = [result.saveKey, result.closeKey, result.settingsKey].includes(defaults.chatKey);
    if (result.chatKey === previousChatKey || result.chatKey === defaults.chatKey) {
      result.chatKey = taken ? previousChatKey : defaults.chatKey;
    }
  }
  return result;
}
export function readPreferences() {
  try { return parsePreferences(localStorage.getItem(preferencesKey)); } catch { return { ...defaults }; }
}

export function excludedPath(path: string, folders: string[]) {
  return folders.some(folder => folder.includes("/") ? path === folder || path.startsWith(folder + "/") : path.split("/").includes(folder));
}
export function indexExclusions(value: string) {
  return value.split(/[,\n]/).map(folder => folder.trim().replace(/\\/g, "/").replace(/^\.?\/|\/$/g, "")).filter(Boolean);
}
