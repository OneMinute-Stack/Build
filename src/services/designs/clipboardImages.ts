import { invoke, isTauri } from "@tauri-apps/api/core";
import { Image as NativeImage } from "@tauri-apps/api/image";
import { imageDimensions } from "../imageAssets";
import { createNode } from "./tree";

function checkSize(width: number, height: number) {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) {
    throw new Error("Use an image smaller than 16 megapixels and 8192 pixels per side.");
  }
}

export async function readCanvasClipboard(): Promise<{ text: string; images: Blob[] }> {
  if (isTauri()) {
    const text = await invoke<string>("plugin:clipboard-manager|read_text").catch(() => "");
    if (text.startsWith("oneminute-design-layers:")) return { text, images: [] };
    const rid = await invoke<number>("plugin:clipboard-manager|read_image").catch(() => null);
    if (rid === null) return { text, images: [] };
    const image = new NativeImage(rid);
    try {
      const { width, height } = await image.size();
      checkSize(width, height);
      const rgba = await image.rgba();
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Couldn’t import the clipboard image.");
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Couldn’t import the clipboard image.")), "image/png"));
      canvas.width = canvas.height = 0;
      return { text, images: [blob] };
    } finally { await image.close(); }
  }
  if (!navigator.clipboard.read) return { text: await navigator.clipboard.readText(), images: [] };
  const items = await navigator.clipboard.read();
  const images: Blob[] = [];
  let text = "";
  for (const item of items) {
    if (item.types.includes("text/plain")) text = await (await item.getType("text/plain")).text();
    const type = item.types.find(type => /^image\/(png|jpeg|webp|gif)$/.test(type));
    if (type) images.push(await item.getType(type));
  }
  return { text, images };
}

export async function clipboardImageNode(blob: Blob, signal: AbortSignal) {
  if (blob.size > 32 * 1024 * 1024) throw new Error("Use an image smaller than 32 MB.");
  const url = URL.createObjectURL(blob);
  try {
    const image = await imageDimensions(url, signal);
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn’t import the clipboard image.");
    let dataURL = "";
    // Keep the document's existing embedded-image size limit and transparency.
    for (;;) {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      dataURL = canvas.toDataURL("image/png");
      if (dataURL.length <= 2_000_000) break;
      dataURL = canvas.toDataURL("image/webp", .9);
      if (dataURL.length <= 2_000_000) break;
      canvas.width = Math.max(1, Math.floor(canvas.width * .75));
      canvas.height = Math.max(1, Math.floor(canvas.height * .75));
    }
    canvas.width = canvas.height = 0;
    signal.throwIfAborted();
    const node = createNode(crypto.randomUUID(), "image");
    node.name = "Pasted image";
    node.bounds.width = image.naturalWidth; node.bounds.height = image.naturalHeight;
    node.style.fill = "#00000000";
    node.image = { dataURL, url: "", sourceUrl: "", alt: "Pasted image", fit: "contain" };
    return node;
  } finally { URL.revokeObjectURL(url); }
}
