import type { ResearchCanvasData } from "./research";

// Transparent raster logos can contain dark lettering chosen for the canvas's
// dark-mode inversion. Lift only neutral dark ink, preserving brand colors.
async function readableLogo(source: string) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const surface = document.createElement("canvas");
  surface.width = image.naturalWidth;
  surface.height = image.naturalHeight;
  const context = surface.getContext("2d");
  if (!context) return source;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, surface.width, surface.height);
  const data = pixels.data;
  let transparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) { transparent = true; break; }
  }
  if (!transparent) return source;
  let changed = false;
  for (let i = 0; i < data.length; i += 4) {
    const maximum = Math.max(data[i], data[i + 1], data[i + 2]);
    const minimum = Math.min(data[i], data[i + 1], data[i + 2]);
    // Use relative saturation: a dark navy icon background can differ by only
    // a few RGB levels but is still colored, unlike neutral logo lettering.
    const neutral = maximum - minimum <= maximum * 0.2;
    if (data[i + 3] && maximum < 100 && neutral) {
      for (let channel = 0; channel < 3; channel++) data[i + channel] = Math.round(237 - 0.86 * data[i + channel]);
      changed = true;
    }
  }
  if (!changed) return source;
  context.putImageData(pixels, 0, 0);
  return surface.toDataURL("image/png");
}

// Bake Excalidraw's invert(93%) hue-rotate(180deg) into paint colors.
// Filtering the whole SVG makes WKWebView rasterize text at thumbnail resolution.
function darkPaint(color: string, context: CanvasRenderingContext2D) {
  if (color === "none" || color === "transparent" || color.startsWith("url(")) return color;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  const [r, g, b] = [red, green, blue].map(value => 0.93 - 0.86 * value / 255);
  const luminance = 0.213 * r + 0.715 * g + 0.072 * b;
  const channels = [r, g, b].map(value => Math.round(Math.max(0, Math.min(1, 2 * luminance - value)) * 255));
  return `rgba(${channels.join(",")},${alpha / 255})`;
}

export async function templateCanvasPreview(canvas: ResearchCanvasData) {
  const { exportToSvg } = await import("@excalidraw/excalidraw");
  const svg: SVGSVGElement = await exportToSvg({ elements: canvas.elements, files: canvas.files, appState: { exportWithDarkMode: false, exportBackground: false }, exportPadding: 16 });
  const pixel = document.createElement("canvas");
  pixel.width = pixel.height = 1;
  const context = pixel.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Could not prepare template colors");
  const colors = new Map<string, string>();
  for (const element of svg.querySelectorAll("[fill], [stroke], [stop-color]")) {
    for (const attribute of ["fill", "stroke", "stop-color"]) {
      const color = element.getAttribute(attribute);
      if (!color) continue;
      if (!colors.has(color)) colors.set(color, darkPaint(color, context));
      element.setAttribute(attribute, colors.get(color)!);
    }
  }
  // Excalidraw applies its dark-theme filter to SVG images, but compensates
  // raster images so their original colors survive. Match that distinction.
  // Filter only the embedded logo, never the whole preview (which blurs text
  // in WKWebView).
  for (const image of svg.querySelectorAll("image")) {
    const source = image.getAttribute("href") ?? image.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (source?.startsWith("data:image/svg+xml")) {
      image.style.filter = "invert(93%) hue-rotate(180deg)";
    } else if (source?.startsWith("data:image/png")) {
      image.setAttribute("href", await readableLogo(source));
    }
  }
  // Shapes and text remain vectors; source image assets are never modified.
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
}
