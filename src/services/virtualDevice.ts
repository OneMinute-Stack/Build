import type { Platform } from "./phoneEngine";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

export type DeviceDownload = { bytes: number; total?: number; bytesPerSecond?: number };
export type DeviceProgress = { label: string; download?: DeviceDownload };

function formatSize(bytes: number) {
  if (!bytes) return "0 MB";
  if (bytes < 1e6) return Math.max(1, Math.round(bytes / 1e3)) + " KB";
  if (bytes < 1e9) return Number((bytes / 1e6).toFixed(1)) + " MB";
  return Number((bytes / 1e9).toFixed(2)) + " GB";
}

export function downloadDetails({ bytes, total, bytesPerSecond }: DeviceDownload) {
  const percent = total ? Math.min(100, Math.floor(bytes * 100 / total)) : undefined;
  const seconds = total && bytesPerSecond ? Math.ceil((total - bytes) / bytesPerSecond) : 0;
  const remaining = seconds < 60 ? seconds + "s" : seconds < 3600 ?
    Math.floor(seconds / 60) + "m " + seconds % 60 + "s" :
    Math.floor(seconds / 3600) + "h " + Math.floor(seconds % 3600 / 60) + "m";
  return {
    percent,
    size: total ? formatSize(bytes) + " / " + formatSize(total) : formatSize(bytes) + " downloaded",
    speed: bytesPerSecond && percent !== 100 ? formatSize(bytesPerSecond) + "/s" : "",
    eta: seconds > 0 ? remaining + " left" : "",
  };
}

export type VirtualModel = { id: string; name: string; version: string };
export type VirtualAction = "check" | "preview" | "accept" | "install" | "start" | "stop" | "restart" | "delete";
export type VirtualState = { version?: string } & (
  | { state: "desktop" | "ready" | "asleep" | "deleted" }
  | { state: "models"; models: VirtualModel[]; needsSdk?: boolean; needsEngine: boolean }
  | { state: "setup"; needsSdk?: boolean; needsRuntime?: boolean; needsEngine: boolean; hasFiles: boolean }
  | { state: "running"; model: string; device: string; token: string; baseUrl: string; graphics?: { name: string; software: boolean } | null }
);

export async function virtualDevice(platform: Platform, action: VirtualAction, model: string, onProgress: (message: DeviceProgress) => void): Promise<VirtualState> {
  if (!isTauri()) return { state: "desktop" };
  const progress = new Channel<DeviceProgress>();
  progress.onmessage = onProgress;
  return invoke("device_engine", { platform, action, model, progress });
}

export async function listVirtualDevices(platform: Platform): Promise<VirtualModel[]> {
  if (!isTauri()) return [];
  const result = await invoke<{ models: VirtualModel[] }>("device_engine", {
    platform, action: "list", progress: new Channel<DeviceProgress>(),
  });
  return result.models;
}
