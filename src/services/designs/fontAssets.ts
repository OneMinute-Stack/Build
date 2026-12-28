export type DesignFont = { id: string; family: string; url: string; sourceUrl: string; weight: string; style: 'normal' | 'italic'; dataURL: string };
export function validateFontUrl(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > 2000) throw new Error('Use a public HTTPS font URL.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Use a public HTTPS font URL without credentials.');
}
export function validateFontMetadata(font: Omit<DesignFont, 'id' | 'dataURL'>) {
  if (typeof font.family !== 'string' || !font.family.trim() || font.family.length > 100 || /[\u0000-\u001f]/.test(font.family)) throw new Error('Font family must contain 1–100 characters.');
  validateFontUrl(font.url); validateFontUrl(font.sourceUrl);
  if (typeof font.weight !== 'string' || !/^\d{1,4}( \d{1,4})?$/.test(font.weight)) throw new Error('Font weight must be a number or range, e.g. 400 or 100 900.');
  const weights = font.weight.split(' ').map(Number);
  if (weights.some(value => value < 1 || value > 1000) || (weights.length === 2 && weights[0] > weights[1])) throw new Error('Font weights must increase within 1–1000.');
  if (!['normal', 'italic'].includes(font.style)) throw new Error('Font style must be normal or italic.');
}
export function validateDesignFont(font: DesignFont) {
  if (!font || typeof font !== 'object') throw new Error('Invalid font asset.');
  validateFontMetadata(font);
  if (!/^[a-f0-9]{64}$/.test(font.id)) throw new Error('Invalid font asset ID.');
  const match = typeof font.dataURL === 'string' && font.dataURL.match(/^data:font\/(woff2?|ttf|otf);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[2].length > Math.ceil(5 * 1024 * 1024 / 3) * 4) throw new Error('Font asset must be WOFF2, WOFF, TTF or OTF, at most 5 MB.');
  const header = atob(match[2].slice(0, 16)).slice(0, 4);
  if (header !== ({ woff2: 'wOF2', woff: 'wOFF', otf: 'OTTO', ttf: '\u0000\u0001\u0000\u0000' }[match[1]]) && !(match[1] === 'ttf' && header === 'true')) throw new Error('Invalid font file signature.');
}
export function fontAliases(designId: string, fonts: DesignFont[] = []) {
  return Object.fromEntries(fonts.map(font => [font.family.toLowerCase(), `Build ${designId} ${font.family.toLowerCase()}`]));
}
