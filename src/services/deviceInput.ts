import type { DeviceScreenClient } from "@expo/hub-client";
import type { IphoneControls } from "../components/devices/IphoneScreen";

export type DeviceScreen = {
  client: DeviceScreenClient;
  iphone?: IphoneControls;
  android: boolean;
  home: () => void;
  screenshot: () => Promise<{ blob: Blob } | null>;
};

export const pauseDevice = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function image(screen: DeviceScreen, signal: AbortSignal) {
  const capture = screen.iphone ? null : await screen.screenshot();
  signal.throwIfAborted();
  const source = screen.iphone?.canvas ?? (capture && await createImageBitmap(capture.blob));
  if (!source) throw Error("Device screenshot unavailable.");
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, 1440 / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.width || !canvas.height) throw Error("Device screen unavailable.");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { imageUrl: canvas.toDataURL("image/png") };
  } finally {
    if ("close" in source) source.close();
  }
}

function point(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw Error("Use coordinates from 0 to 1 relative to the device screen.");
  }
  return value;
}

// Send native key transitions rather than replacing the user's clipboard.
const plain = "1234567890-=[]\\;',./`";
const shifted = "!@#$%^&*()_+{}|:\"<>?~";
const codes = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0",
  "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Comma", "Period", "Slash", "Backquote"];

function keyCode(key: string) {
  if (key === " ") return "Space";
  if (key === "\n") return "Enter";
  if (/^[a-z]$/i.test(key)) return "Key" + key.toUpperCase();
  return codes[Math.max(plain.indexOf(key), shifted.indexOf(key))];
}

async function type(screen: DeviceScreen, text: unknown, signal: AbortSignal) {
  if (typeof text !== "string" || !text.length || text.length > 512) throw Error("Provide up to 512 characters.");
  const keys = Array.from(text);
  if (keys.some(key => screen.android ? key.length !== 1 : !keyCode(key))) throw Error("Unsupported keyboard character. Use the on-screen keyboard.");
  for (const key of keys) {
    signal.throwIfAborted();
    const shift = /[A-Z]/.test(key) || shifted.includes(key);
    const press = (code: string, down: boolean) => {
      if (screen.iphone) return screen.iphone.stream.key({ code, metaKey: false, ctrlKey: false }, down);
      return screen.client.sendKey({ code, key: code === "ShiftLeft" ? "Shift" : key === "\n" ? "Enter" : key, phase: down ? "down" : "up", repeat: false, shiftKey: shift });
    };
    if (shift && !screen.android) press("ShiftLeft", true);
    try {
      if (!press(keyCode(key) ?? "", true)) throw Error("The device keyboard is unavailable.");
      if (!screen.android) press(keyCode(key), false);
    } finally {
      if (shift && !screen.android) press("ShiftLeft", false);
    }
    await pauseDevice(screen.iphone ? 45 : 12);
  }
}

export async function deviceInput(screen: DeviceScreen, args: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted();
  if (args.action === "screenshot") return image(screen, signal);
  if (!screen.iphone && screen.client.inputError) throw Error("Device input is unavailable. Check the connection in Devices.");
  if (args.action === "home") screen.home();
  else if (args.action === "type") await type(screen, args.text, signal);
  else if (args.action === "tap" || args.action === "swipe") {
    const x = point(args.x), y = point(args.y);
    const swipe = args.action === "swipe";
    const endX = swipe ? point(args.toX) : x, endY = swipe ? point(args.toY) : y;
    // Input uses the flat screen, independent of zoom and the 3D camera.
    function touch(phase: "begin" | "move" | "end", x: number, y: number) {
      if (screen.iphone) screen.iphone.stream.touch(phase === "begin" ? "down" : phase === "end" ? "up" : phase, x, y);
      else screen.client.sendTouch({ phase, x, y, cancelled: signal.aborted });
    }
    touch("begin", x, y);
    let lastX = x, lastY = y;
    try {
      if (!swipe) await pauseDevice(55);
      else for (let i = 1; i <= 18; i++) {
        await pauseDevice(16);
        signal.throwIfAborted();
        lastX = x + (endX - x) * i / 18;
        lastY = y + (endY - y) * i / 18;
        touch("move", lastX, lastY);
      }
    } finally { touch("end", lastX, lastY); }
  } else throw Error("Unsupported device action.");
  signal.throwIfAborted();
  return { success: true };
}
