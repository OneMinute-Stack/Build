import { invoke, isTauri } from "@tauri-apps/api/core";
import { contextOptions } from "./chat/workspaceContext";
import { phonePlatforms, type Platform } from "./phoneEngine";
import { listVirtualDevices } from "./virtualDevice";

export type DeviceTarget = {
  id: string; name: string; platform: Platform; kind: "phone" | "simulator" | "emulator";
  running: boolean; model: string; detail: string;
};
type Session = { platform: Platform; phone?: string; name?: string; model?: string };

export const deviceRequest = <T = void>(request: object) => invoke<T>("device_preview", { request });
export const createDeviceMessage = "Ask the user to create a simulator or emulator in Build’s Devices tab, then try again.";

// Inventory is read only when opening the picker or when a coding agent asks.
// Never send stream addresses, tokens, serial numbers or pairing data to a model.
export async function deviceTargets(): Promise<DeviceTarget[]> {
  if (!isTauri()) return [];
  const [sessions, ...catalogs] = await Promise.all([
    deviceRequest<Session[]>({ action: "sessions" }),
    ...phonePlatforms.map(platform => listVirtualDevices(platform)),
  ] as const);
  const targets: DeviceTarget[] = [];
  for (const [i, platform] of phonePlatforms.entries()) {
    const kind = platform === "ios" ? "simulator" : "emulator";
    for (const model of catalogs[i]) {
      const running = sessions.some(s => s.platform === platform && s.model === model.id);
      targets.push({ id: platform + ":" + model.id, platform, kind, name: model.name, model: model.id, running,
        detail: (platform === "ios" ? "iOS " : "Android ") + model.version + " · " + (running ? "Running" : "Saved") });
    }
  }
  for (const { platform, phone, name } of sessions) {
    if (phone && name) targets.push({ id: "phone:" + phone, platform, kind: "phone", name, model: phone,
      running: true, detail: platform === "ios" ? "Connected iPhone" : "Connected Android" });
  }
  return targets;
}

// A typed name may have been submitted before the menu loaded. Only an
// explicit picker reference can authorize a phone, never pasted text.
export function resolveDeviceIds(targets: DeviceTarget[], ids: string[]) {
  if (!ids.some(id => id.startsWith("@"))) return ids;
  const options = contextOptions({ Devices: targets }, "Devices", "");
  return ids.map(id => {
    if (!id.startsWith("@")) return id;
    const match = options.find(option => option.token === id)?.reference?.id;
    if (!match || match.startsWith("phone:")) throw Error("Ask the user to select " + id + " from the @Devices/ menu.");
    return match;
  });
}

export function chooseDevice(targets: DeviceTarget[], selected: string[], requested?: string) {
  if (requested && selected.length && !selected.includes(requested)) throw Error("Use the device the user mentioned.");
  if (!requested && selected.length > 1) throw Error("Choose one of the mentioned device IDs.");
  const id = requested || selected[0];
  const virtual = targets.filter(t => t.kind !== "phone");
  const target = id ? targets.find(t => t.id === id) : virtual.find(t => t.running) ?? virtual[0];
  if (!target) throw Error(id ? "The requested device is unavailable. Ask the user to reconnect or select it again." : createDeviceMessage);
  if (target.kind === "phone" && !selected.includes(target.id)) throw Error("Ask the user to select this phone with @Devices/ before testing it.");
  if (!target.running && virtual.some(t => t.running && t.platform === target.platform)) {
    throw Error("A different device is running on this platform. Ask the user to switch devices in Build.");
  }
  return target;
}
