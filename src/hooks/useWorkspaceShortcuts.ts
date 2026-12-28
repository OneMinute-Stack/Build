import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { usePreference } from "./usePreferences";
import { chatFullscreenShortcut, closeTabShortcut, commandPaletteShortcut, profileShortcut, shortcuts, shortcutValue } from "../services/settings/shortcuts";
import { useNativeShortcuts } from "./useNativeShortcuts";

function visibleChatToggle() {
  // An assistant window can be open alongside the Coding Agent. Prefer the
  // focused chat, then the foreground window rendered above the workspace.
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-chat-fullscreen]"))
    .filter(button => !button.closest("[inert]") && button.getClientRects().length);
  return buttons.find(button => button.closest(".workspace-chat")?.contains(document.activeElement))
    ?? buttons[buttons.length - 1];
}

export function useWorkspaceShortcuts({ goToPage, settings, commandPalette, profile, chat, save, close, open, search, toggleSidebar, toggleTerminal, disabled, editorActive = true }: { goToPage: (index: number) => void; settings: () => void; commandPalette: () => void; profile: () => void; chat: () => void; search: () => void; save: () => void; close: () => void; open: () => void; toggleSidebar: () => void; toggleTerminal: () => void; disabled: boolean; editorActive?: boolean }) {
  const saveKey = usePreference("saveKey"), closeKey = usePreference("closeKey");
  const settingsKey = usePreference("settingsKey"), chatKey = usePreference("chatKey");
  useNativeShortcuts(action => {
    if (disabled || document.querySelector("dialog[open]")) return;
    if (action.startsWith("page-")) {
      if (document.querySelector("[data-recording-shortcut]")) return;
      const digit = action.slice(5);
      // Honor any custom binding saved before number keys became reserved.
      const preferences = { saveKey, closeKey, settingsKey, chatKey };
      const binding = shortcuts.find(id => preferences[id] === `Mod+${digit}`);
      if (binding) ({ saveKey: save, closeKey: close, settingsKey: settings, chatKey: chat })[binding]();
      else goToPage(Number(digit) - 1);
    } else if (action === "close-tab" && editorActive && !document.querySelector("[data-recording-shortcut]")) close();
    else if (action === "open") open();
    else if (action === "search") search();
    else if (action === "profile" && !document.querySelector("[data-recording-shortcut]")) profile();
    else if (action === "command-palette" && !document.querySelector("[data-recording-shortcut]")) commandPalette();
    else if (action === "sidebar") toggleSidebar();
    else if (action === "terminal") toggleTerminal();
  });
  useEffect(() => {
    const preferences = { saveKey, closeKey, settingsKey, chatKey };
    const native = isTauri();
    function keydown(event: KeyboardEvent) {
      if (document.querySelector("dialog[open]") || (event.target as HTMLElement).closest?.("[data-recording-shortcut]")) return;
      const mac = /Mac|iPhone|iPad/.test(navigator.platform);
      const value = shortcutValue(event, mac);
      const pageKey = /^Mod\+[1-7]$/.test(value);
      if (native && (pageKey || value === closeTabShortcut)) return;
      if (!(event.ctrlKey && (event.target as HTMLElement).closest?.(".terminal-surface"))) {
        if (value === chatFullscreenShortcut && !document.hidden && !document.querySelector("[data-recording-shortcut]")) {
          const toggle = visibleChatToggle();
          if (toggle && !toggle.disabled) {
            event.preventDefault(); event.stopImmediatePropagation();
            if (!disabled && !event.repeat) toggle.click();
            return;
          }
        }
        const binding = value === closeTabShortcut ? "closeKey" : shortcuts.find(id => preferences[id] === value);
        if (binding && (editorActive || binding === "settingsKey" || binding === "chatKey")) {
          event.preventDefault(); event.stopImmediatePropagation();
          if (!disabled && !event.repeat) ({ saveKey: save, closeKey: close, settingsKey: settings, chatKey: chat })[binding]();
          return;
        }
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.code === "Backquote" && !event.isComposing) {
        if (native) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (!disabled && !document.querySelector("dialog[open]") && !event.repeat) toggleTerminal();
        return;
      }
      // Keep shell control sequences (Ctrl+C, Ctrl+S, Ctrl+W, etc.) in the PTY.
      if (event.ctrlKey && (event.target as HTMLElement).closest?.(".terminal-surface")) return;
      if (value === commandPaletteShortcut || value === profileShortcut) {
        if (native || document.querySelector("[data-recording-shortcut]")) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (!disabled && !event.repeat) (value === profileShortcut ? profile : commandPalette)();
        return;
      }
      if (pageKey) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!disabled && !event.repeat) goToPage(Number(value.slice(-1)) - 1);
        return;
      }
      const modifier = mac ? event.metaKey : event.ctrlKey;
      if (modifier && event.shiftKey && !event.altKey && event.key.toLowerCase() === "f" && !event.isComposing) {
        if (native) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (!disabled && !document.querySelector("dialog[open]") && !event.repeat) search();
        return;
      }
      if (!modifier || event.altKey || event.shiftKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (native && (key === "o" || key === "b")) return;
      if (!editorActive && (key === "s" || key === "w")) return;
      const action = key === "o" ? open : key === "b" ? toggleSidebar : null;
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      if (!disabled && !document.querySelector("dialog[open]") && !event.repeat) action();
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [goToPage, saveKey, closeKey, settingsKey, chatKey, settings, commandPalette, profile, chat, save, close, open, search, toggleSidebar, toggleTerminal, disabled, editorActive]);
}
