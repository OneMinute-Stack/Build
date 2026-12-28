import type { AgentItem } from '../chat/native';
import { integer, record, text } from '../researchAI/artifacts';

export type DesignReferenceImage = { id: string; name: string; url: string; message: string };
/** References stay in the local tool context; never send image bytes back as text. */
export function designReferenceImages(items: AgentItem[]): DesignReferenceImage[] {
  const images = items.filter(item => item.kind === 'user' && item.delivery !== 'failed' && item.delivery !== 'cancelled').flatMap(item => (item.images ?? []).map((image, index) => ({ id: `${item.clientId ?? item.id}:${index}`, name: image.name, url: image.url, message: item.text.slice(0, 100) })));
  return images.slice(-12);
}
export function referenceMetadata(images: DesignReferenceImage[] = []) {
  return images.map(({ url: _bytes, ...image }) => image);
}

type PixelSource = { width: number; height: number; read: (x: number, y: number, size: number) => Uint8ClampedArray };
export function sampleReferencePixels(source: PixelSource, args: Record<string, unknown>) {
  const coordinates = args.coordinates ?? 'normalized';
  if (coordinates !== 'normalized' && coordinates !== 'pixels') throw new Error('Coordinates must be normalized or pixels.');
  const radius = integer(args.radius, 0, 10);
  const points = args.points;
  if (!Array.isArray(points) || !points.length || points.length > 64) throw new Error('Provide 1–64 points in one batch.');
  const pixels = points.map(value => {
    if (!Array.isArray(value) || value.length !== 2 || value.some(n => typeof n !== 'number' || !Number.isFinite(n))) throw new Error('Each point must be [x,y].');
    return value.map((n, axis) => {
      const limit = (axis ? source.height : source.width) - 1;
      if (n < 0 || n > (coordinates === 'normalized' ? 1 : limit) || (coordinates === 'pixels' && !Number.isInteger(n))) throw new Error('Point is outside the image or is not an integer pixel.');
      return Math.round(coordinates === 'normalized' ? n * limit : n);
    });
  });
  const colors = pixels.map(([x, y]) => {
    // Clamp patch radius at edges without shifting the requested center pixel.
    const r = Math.min(radius, x, y, source.width - 1 - x, source.height - 1 - y), size = 2 * r + 1;
    const rgba = source.read(x - r, y - r, size), count = size * size;
    const channels = [0, 1, 2, 3].map(channel => {
      if (!r) return rgba[channel];
      return Array.from({ length: count }, (_, i) => rgba[i * 4 + channel]).sort((a, b) => a - b)[Math.floor(count / 2)];
    });
    return '#' + channels.slice(0, channels[3] === 255 ? 3 : 4).map(n => n.toString(16).padStart(2, '0')).join('');
  });
  return { width: source.width, height: source.height, colorSpace: 'srgb', method: radius ? 'patch-median' : 'exact-pixel', pixels, colors };
}

/** One native-resolution sRGB canvas is cached, bounded to 16 megapixels. */
export function createReferenceColorSampler() {
  let cached: { url: string; canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | undefined;
  return async (args: Record<string, unknown>, images: DesignReferenceImage[], signal: AbortSignal) => {
    signal.throwIfAborted();
    const referenceId = args.referenceId === undefined ? images[images.length - 1]?.id : text(args.referenceId, 200);
    const image = images.find(image => image.id === referenceId);
    if (!image) throw new Error('Reference image not found. Read design_read_canvas for available references, or attach an image.');
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.url) || image.url.length > 7_000_000) throw new Error('Exact sampling requires an attached PNG, JPEG or WebP image up to 5 MB.');
    if (!cached || cached.url !== image.url) {
      cached = undefined;
      const decoded = new Image();
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); decoded.onload = decoded.onerror = null; signal.removeEventListener('abort', abort); };
        const abort = () => { cleanup(); decoded.src = ''; reject(signal.reason); };
        const timer = setTimeout(() => { cleanup(); decoded.src = ''; reject(new Error('Reference image decoding timed out.')); }, 10000);
        decoded.onload = () => { cleanup(); resolve(); };
        decoded.onerror = () => { cleanup(); reject(new Error('Could not decode the reference image.')); };
        signal.addEventListener('abort', abort, { once: true });
        decoded.src = image.url;
        if (signal.aborted) abort();
      });
      signal.throwIfAborted();
      const width = decoded.naturalWidth, height = decoded.naturalHeight;
      if (!width || !height || width * height > 16_000_000) { decoded.src = ''; throw new Error('Reference exceeds 16 megapixels. Attach a crop; sampling never downsizes pixels.'); }
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!context) throw new Error('sRGB pixel sampling is unavailable.');
      // Browser decoding applies embedded ICC profiles. CSS hex colors are sRGB.
      context.drawImage(decoded, 0, 0); decoded.src = '';
      cached = { url: image.url, canvas, context };
    }
    signal.throwIfAborted();
    const { canvas, context } = cached;
    const result = sampleReferencePixels({ width: canvas.width, height: canvas.height, read: (x, y, size) => context.getImageData(x, y, size, size).data }, record(args));
    return { referenceId, ...result };
  };
}
