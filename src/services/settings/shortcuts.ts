import { defaultOrder, workspaceTools, type SidebarTool } from "../workspaceTools.ts";
import { defaults, type Preferences } from "./preferences.ts";

export const bindings = {
  settingsKey: "Open Settings", saveKey: "Save file", closeKey: "Close tab", chatKey: "Toggle Coding Agents",
};
export type Binding = keyof typeof bindings;
export const shortcuts = Object.keys(bindings) as Binding[];
export function pageShortcuts(order: readonly SidebarTool[] = defaultOrder) {
  return order.map((tool, index) => [`Go to ${workspaceTools[tool].title}`, `Mod+${index + 1}`]);
}
export const closeTabShortcut = "Mod+Shift+X";
export const profileShortcut = "Mod+P";
export const commandPaletteShortcut = "Mod+Shift+P";
export const chatFullscreenShortcut = "Mod+Shift+K";
export const previousTabShortcut = "Mod+Alt+ArrowLeft";
export const nextTabShortcut = "Mod+Alt+ArrowRight";
export const nativeShortcuts = [
  ["Close active tab", closeTabShortcut],
  ["Previous tab", previousTabShortcut], ["Next tab", nextTabShortcut],
  ["Open project", "Mod+O"], ["Search codebase", "Mod+Shift+F"], ["Toggle sidebar", "Mod+B"],
  ["Open Profile", profileShortcut],
  ["Open Command Palette", commandPaletteShortcut],
  ["Expand or restore open chat", chatFullscreenShortcut],
  ["Add selected code to chat", "Mod+J"], ["Toggle terminal", "Ctrl+`"], ["Format document", "Shift+Alt+F"], ["New window", "Mod+Shift+N"],
  ["New browser tab", "Mod+T"], ["Add page to shortcuts", "Mod+D"], ["Reload webpage", "Mod+R"], ["Zoom in", "Mod+="], ["Zoom out", "Mod+-"],
];
export function displayKeys(value: string, mac: boolean) {
  return value.replace("Mod", mac ? "⌘" : "Ctrl").replace("Alt", mac ? "⌥" : "Alt")
    .replace("ArrowLeft", "←").replace("ArrowRight", "→").split("+");
}
export function shortcutValue(event: KeyboardEvent, mac: boolean) {
  if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) || event.isComposing) return "";
  if (event.altKey && !event.shiftKey) {
    if (event.key === "ArrowLeft") return previousTabShortcut;
    if (event.key === "ArrowRight") return nextTabShortcut;
  }
  const key = event.code.startsWith("Key") ? event.code.slice(3)
    : event.code.startsWith("Digit") ? event.code.slice(5) : event.key.toUpperCase();
  return /^[A-Z0-9,./;]$/.test(key) ? "Mod+" + (event.shiftKey ? "Shift+" : "") + (event.altKey ? "Alt+" : "") + key : "";
}
export function shortcutConflict(value: string, key: Binding, preferences: Preferences, order?: readonly SidebarTool[]) {
  const conflict = shortcuts.find(id => id !== key && (preferences[id] === value || defaults[id] === value));
  if (conflict) return bindings[conflict];
  const reserved = [...nativeShortcuts, ...pageShortcuts(order)].find(([, binding]) => binding === value);
  if (reserved) return reserved[0];
  if (/^Mod\+(Shift\+)?[ACVXZYNQHPFL]$/.test(value)) return "a system shortcut";
}
