import { invoke, isTauri } from "@tauri-apps/api/core";

// Synchronous reads and cross-window storage events use WebKit as a cache.
// A pending marker survives a window closing before the SQLite commit returns.
const prefix = "build.pending:";
const managed = (key: string) => key.startsWith("oms.") || key.startsWith("build.chat.") ||
  key === "build.coding.approvals.v1" || key === "oneminute-build.recent-projects";
let desktop = false;
let queue = Promise.resolve();
export let storageError = "";

function failed(error: unknown) {
  storageError = String(error);
  window.dispatchEvent(new Event("build-storage-error"));
}

export async function initializeStorage() {
  if (!isTauri()) return;
  desktop = true;
  try {
    const keys = Object.keys(localStorage);
    const legacy = Object.fromEntries(keys.filter(managed).map(key => [key, localStorage.getItem(key)]));
    const markers = keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)).filter(managed);
    const pending = Object.fromEntries(markers.map(key => [key, localStorage.getItem(key)]));
    const values = await invoke<Record<string, string>>("storage_load", { legacy, pending });
    storageError = "";
    for (const key of new Set([...Object.keys(legacy), ...Object.keys(values), ...markers])) {
      if (localStorage.getItem(key) !== (legacy[key] ?? null)) continue;
      if (values[key] === undefined) localStorage.removeItem(key);
      else if (values[key] !== legacy[key]) localStorage.setItem(key, values[key]);
      localStorage.removeItem(prefix + key);
    }
  } catch (error) { failed(error); }
}

function persist(key: string, value: string | null) {
  if (desktop && localStorage.getItem(key) === value && !localStorage.getItem(prefix + key)) return;
  if (desktop) localStorage.setItem(prefix + key, "1");
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  if (!desktop) return;
  queue = queue.then(async () => {
    if (localStorage.getItem(key) !== value) return;
    await invoke("storage_write", { key, value });
    if (localStorage.getItem(key) === value) localStorage.removeItem(prefix + key);
  }).catch(failed);
}

export const appStorage = {
  setItem: (key: string, value: string) => persist(key, value),
  removeItem: (key: string) => persist(key, null),
};
export const flushStorage = () => queue;

export function evictSetting(key: string) {
  localStorage.removeItem(key);
  localStorage.removeItem(prefix + key);
  window.dispatchEvent(new StorageEvent("storage", { key }));
}
