export type DesignImage = {
  dataURL?: string;
  url: string;
  sourceUrl: string;
  alt: string;
  fit: 'cover' | 'contain';
};

export function publicImageUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2000) throw new Error('Use a public HTTPS image URL.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Use public HTTPS URLs without credentials or custom ports.');
  return url.href;
}

export function validateDesignImage(value: unknown): asserts value is DesignImage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Image properties are required.');
  const image = value as DesignImage;
  // Clipboard imports are self-contained and have no public source URL.
  if (!(image.dataURL && image.url === '' && image.sourceUrl === '')) {
    publicImageUrl(image.url); publicImageUrl(image.sourceUrl);
  }
  if (typeof image.alt !== 'string' || !image.alt.trim() || image.alt.length > 500) throw new Error('Describe the image in 1–500 characters.');
  if (!['cover', 'contain'].includes(image.fit)) throw new Error('Image fit must be cover or contain.');
  // Links are the default. Optional downloaded copies contain raster image data only.
  if (image.dataURL !== undefined && (typeof image.dataURL !== 'string' || image.dataURL.length > 2_000_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataURL))) throw new Error('Use an imported raster image smaller than 2 MB.');
}
