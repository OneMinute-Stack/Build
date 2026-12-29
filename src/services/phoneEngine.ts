import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { DeviceProgress } from "./virtualDevice";

export type Platform = "ios" | "android";
export const phonePlatforms: readonly Platform[] = /Mac/.test(navigator.platform) ? ["ios", "android"] : ["android"];
export type Phone = { id: string; name: string };
/** What the person needs while pairing: this computer's name and a code (iPhone), or a QR code to scan (Android). */
export type Pairing = { name?: string; code?: string; qr?: string[]; allow?: boolean; cable?: boolean };
export type PhoneProgress = DeviceProgress & { pairing?: Pairing };
export type PhoneSession = {
  state: "running"; previewId: string; id: string; name: string; wireless: boolean; device?: string; baseUrl: string; token: string; phones: Phone[];
};
export type PhoneAction = "check" | "install" | "pair" | "connect" | "disconnect" | "forget";
export type PhoneState =
  | { state: "desktop" | "asleep" | "cancelled" }
  | { state: "setup"; name?: string }
  | { state: "ready"; name?: string; phones: Phone[] }
  | { state: "paired"; phone: Phone }
  | { state: "lost"; error: string }
  | PhoneSession;

export async function phoneEngine(platform: Platform, action: PhoneAction, id?: string, onProgress?: (message: PhoneProgress) => void): Promise<PhoneState> {
  if (!isTauri()) return { state: "desktop" };
  const progress = new Channel<PhoneProgress>();
  if (onProgress) progress.onmessage = onProgress;
  return invoke("phone_engine", { platform, action, id, progress });
}

export async function cancelPhone(platform: Platform) {
  if (isTauri()) await invoke("phone_cancel", { platform });
}
