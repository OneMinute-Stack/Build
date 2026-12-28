// Accept only passive, self-contained SVG artwork;
// never attach downloaded markup to the application DOM.
export function validateSvg(dataURL: string) {
  const markup = new TextDecoder().decode(Uint8Array.from(atob(dataURL.split(',')[1]), c => c.charCodeAt(0)));
  if (/<!DOCTYPE|<!ENTITY/i.test(markup)) throw new Error('Use a self-contained SVG without document entities.');
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const tags = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'title', 'desc', 'use']);
  if (doc.documentElement.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('Invalid SVG image.');
  for (const node of doc.querySelectorAll('*')) {
    if (!tags.has(node.localName)) throw new Error('Use a static SVG or a PNG version of this image.');
    for (const attr of node.attributes) {
      const externalUrl = [...attr.value.matchAll(/url\(([^)]*)\)/gi)].some(match => !match[1].trim().replace(/^["']|["']$/g, '').startsWith('#'));
      if (/^on/i.test(attr.name) || (/href$/i.test(attr.name) && !attr.value.startsWith('#')) ||
          externalUrl || /(?:@import|expression\s*\(|\\)/i.test(attr.value)) {
        throw new Error('SVG images must not contain scripts or external resources.');
      }
    }
  }
}

export async function imageDimensions(src: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); image.onload = null; image.onerror = null; };
    const fail = (error: unknown) => { cleanup(); image.src = ''; reject(error); };
    const abort = () => fail(new DOMException('Image import cancelled.', 'AbortError'));
    const timer = setTimeout(() => fail(new Error('Image decoding timed out.')), 10000);
    signal.addEventListener('abort', abort, { once: true });
    image.onerror = () => fail(new Error('The image link could not be loaded or decoded. Try another source, or use download mode if direct linking is blocked.'));
    image.onload = () => {
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || width > 8192 || height > 8192 || width * height > 16000000) {
        fail(new Error('Use an image smaller than 16 megapixels and 8192 pixels per side.')); return;
      }
      cleanup(); resolve(image);
    };
    image.src = src;
  });
}

