import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { openUrl } from "@tauri-apps/plugin-opener";
import { flushStorage } from "../appStorage";
import { version } from "../../../package.json";
import { readLocalState, saveLocalState } from "../ideSession";

export const releases = "https://github.com/OneMinute-Stack/Build/releases";
const system = /Win/.test(navigator.platform) ? "windows" : /Mac/.test(navigator.platform) ? "macos" : "linux";
const target = system === "macos" ? "darwin" : system;
const arch = system === "macos" ? "aarch64" : "x86_64";
const feed = `https://raw.githubusercontent.com/OneMinute-Stack/Build/updates-${target}/latest-${target}-${arch}.json`;
export const releaseUrl = (value: string) => `${releases}/tag/${system}-v${value}`;
export const buildVersion = version;
export const updateKey = "oms.ide.last-update-check";
export type Release = { version: string; checked: number; newer: boolean };
let pending: Promise<Release> | undefined;
function isNewer(latest: string, installed = version) {
  const current = installed.split(".").map(Number);
  const difference = latest.split(".").map((n, i) => Number(n) - current[i]).find(n => n !== 0);
  return (difference ?? 0) > 0;
}

// Only the main window records the running version. An available or downloaded
// release is never proof that installation completed.
const installedKey = "oms.ide.last-installed-version";
export function hasInstalledUpdate() {
  if (!isTauri() || getCurrentWebview().label !== "main") return false;
  const previous = readLocalState<unknown>(installedKey, null);
  return typeof previous === "string" && /^\d+\.\d+\.\d+$/.test(previous) && isNewer(version, previous);
}
export function rememberInstalledVersion() {
  if (isTauri() && getCurrentWebview().label === "main") saveLocalState(installedKey, version);
}
export function lastCheck() {
  const release = readLocalState<Release | null>(updateKey, null);
  if (!release || typeof release.version !== "string" || !/^\d+\.\d+\.\d+$/.test(release.version) || !Number.isFinite(release.checked)) return null;
  return { ...release, newer: isNewer(release.version) };
}
function checkManualRelease() {
  if (pending) return pending;
  pending = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const result = await fetch(feed, { credentials: "omit", signal: controller.signal });
      if (!result.ok) throw new Error("Could not read the latest public release.");
      const latest = (await result.json()).version;
      if (typeof latest !== "string" || !/^\d+\.\d+\.\d+$/.test(latest)) throw new Error("Unknown release version.");
      const release = { version: latest, checked: Date.now(), newer: isNewer(latest) };
      saveLocalState(updateKey, release);
      return release;
    } finally { clearTimeout(timer); }
  })().finally(() => { pending = undefined; });
  return pending;
}

export type UpdateState =
  | { phase: "idle" | "checking" }
  | { phase: "current"; checked: number }
  | { phase: "available" | "ready" | "installing"; version: string }
  | { phase: "downloading"; version: string; percent: number | null }
  | { phase: "failed"; version: string | null; message: string };

const currentKey = "oms.ide.last-signed-update-check";
export const updateIntervalMs = 6 * 60 * 60 * 1000;
type Action = { type: "status" | "check" } | { type: "install"; version: string };
const nativeUpdate = (action: Action) => invoke<UpdateState | { phase: "manual" }>("build_update", { action });

function manualState(release: Release | null): UpdateState {
  if (!release) return { phase: "idle" };
  return release.newer ? { phase: "available", version: release.version } : { phase: "current", checked: release.checked };
}

export async function observeUpdates(receive: (state: UpdateState) => void) {
  const stop = isTauri() ? await getCurrentWebview().listen<UpdateState>("build-update", ({ payload }) => receive(payload)) : () => {};
  try {
    const state = isTauri() ? await nativeUpdate({ type: "status" }) : { phase: "manual" as const };
    const manual = state.phase === "manual";
    const cached = readLocalState<{ version: string; checked: number } | null>(currentKey, null);
    const checked = manual ? lastCheck()?.checked : cached?.version === version ? cached.checked : undefined;
    const age = checked && Number.isFinite(checked) ? Date.now() - checked : updateIntervalMs;
    const delay = age >= 0 && age < updateIntervalMs ? updateIntervalMs - age : 0;
    if (state.phase === "manual") receive(manualState(lastCheck()));
    else if (state.phase === "idle" && delay && checked) receive({ phase: "current", checked });
    else receive(state);
    return { stop, manual, delay: state.phase === "idle" || manual || state.phase === "current" ? delay : updateIntervalMs };
  } catch (error) { stop(); throw error; }
}

export async function checkUpdates(manual: boolean): Promise<UpdateState> {
  if (manual) return manualState(await checkManualRelease());
  const state = await nativeUpdate({ type: "check" });
  if (state.phase === "manual") throw new Error("Signed updates are unavailable.");
  if (state.phase === "current") saveLocalState(currentKey, { checked: state.checked, version });
  else if ("version" in state && state.version) saveLocalState(currentKey, null);
  return state;
}

export async function applyUpdate(state: UpdateState) {
  if (state.phase === "available") {
    if (isTauri()) await openUrl(releaseUrl(state.version));
    else window.open(releaseUrl(state.version), "_blank", "noopener,noreferrer");
  } else if (state.phase === "ready") {
    await flushStorage();
    await nativeUpdate({ type: "install", version: state.version });
  }
}

export function updateLabel(state: UpdateState) {
  switch (state.phase) {
    case "available": return "Update";
    case "downloading": return state.percent === null ? "Downloading…" : `Downloading ${state.percent}%`;
    case "ready": return "Install & restart";
    case "installing": return "Installing…";
    case "failed": return state.version ? "Retry update" : "";
    default: return "";
  }
}

export function updateDescription(state: UpdateState) {
  switch (state.phase) {
    case "idle": return `Installed version ${buildVersion}`;
    case "checking": return "Checking GitHub…";
    case "current": return `Up to date · Checked ${new Date(state.checked).toLocaleString()}`;
    case "available": return `Version ${state.version} is available. Open the release notes to download it.`;
    case "downloading": return `Downloading Build ${state.version}…`;
    case "ready": return `Build ${state.version} is ready. Installation restarts all Build windows.`;
    case "installing": return `Installing Build ${state.version}. Build will restart automatically.`;
    case "failed": return state.message;
  }
}
