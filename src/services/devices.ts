import { invoke, isTauri } from "@tauri-apps/api/core";
import { phonePlatforms } from "./phoneEngine";
import iosFrame from "../assets/devices/ios-frame.svg";
import androidFrame from "../assets/devices/android-frame.svg";

export const simulator = 0, pixel = 1, iphone = 2, androidPhone = 3, newPhone = 4;
export const devices = [
  { model: "New simulator", os: "iOS", frame: iosFrame },
  { model: "New emulator", os: "Android", frame: androidFrame },
  // The user's own phones, which bring their own names, and the page that adds one.
  { model: "Connect a device", os: "iOS", frame: iosFrame },
  { model: "Connect a device", os: "Android", frame: androidFrame },
  { model: "Connect a device", os: "", frame: iosFrame },
];
export const virtualDevices = phonePlatforms.includes("ios") ? [simulator, pixel] : [pixel];

/** Messages from the streaming engine can name its parts, which mean nothing to people. */
export function plainMessage(text: string) {
  return /scrcpy|serve-(?:emu|sim)|device hub|h\.264|webcodecs|\badb\b/i.test(text) ? "The screen stopped. Trying again…" : text;
}

export const scenes = ["Midnight", "Aurora", "Studio", "Grid"] as const;
export type Background = {
  scene: typeof scenes[number];
  tint: string;
  intensity: number;
  live: boolean;
  speed: number;
};
export const defaultBackground: Background = { scene: "Midnight", tint: "", intensity: 2, live: false, speed: 1 };
export const intensities = [0, .48, .76, .9, 1];
export const speeds = [.5, 1, 2];
export const zoomLevels = [7.5, 15, 30, 45, 60, 68, 75, 78];

export async function saveDeviceScreen(model: string, canvas: HTMLCanvasElement) {
  const png = canvas.toDataURL();
  const name = model + " screenshot";
  if (isTauri()) {
    const size = `width="${canvas.width}" height="${canvas.height}"`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size}><image ${size} href="${png}"/></svg>`;
    await invoke("designs_export_artwork", { name, svg, format: "png", scale: 1 });
  } else {
    const link = document.createElement("a");
    link.download = name + ".png";
    link.href = png;
    link.click();
  }
}

export async function captureDevice(name: string, blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create screenshot.");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  await saveDeviceScreen(name, canvas);
}
