import { appStorage } from "../services/appStorage.ts";
import { useSyncExternalStore } from "react";
import { preferencesKey, readPreferences, serializePreferences, type Preferences } from "../services/settings/preferences";

let current = readPreferences();
const listeners = new Set<() => void>();
function refresh() {
  const next = readPreferences();
  // Unrelated settings should not cause Monaco to re-tokenize open files.
  for (const mode of ["dark", "light"] as const) {
    if (JSON.stringify(next.codeColors[mode]) === JSON.stringify(current.codeColors[mode])) {
      next.codeColors[mode] = current.codeColors[mode];
    }
  }
  current = next;
  for (const listener of listeners) listener();
}
function onStorage(event: StorageEvent) {
  if (!event.key || event.key === preferencesKey) refresh();
}
function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}
export function updatePreferences(patch: Partial<Preferences>) {
  try { appStorage.setItem(preferencesKey, serializePreferences({ ...readPreferences(), ...patch })); }
  catch { return false; }
  refresh();
  return true;
}
export function usePreferences() {
  return useSyncExternalStore(subscribe, () => current);
}

export function usePreference<K extends keyof Preferences>(key: K) {
  return useSyncExternalStore(subscribe, () => current[key]);
}
