import { invoke } from '@tauri-apps/api/core';
import { applyDesignOperation, type DesignDocument, type DesignOperation } from '../designs/model';
import { validateDesignFont, validateFontMetadata, type DesignFont } from '../designs/fontAssets';
import { record, text } from '../researchAI/artifacts';

export async function importFontOperation(design: DesignDocument, args: Record<string, unknown>, signal: AbortSignal): Promise<DesignOperation> {
  if (args.revision !== design.revision) throw new Error('The design changed. Read the canvas again before importing a font.');
  signal.throwIfAborted();
  const metadata = { family: text(args.family, 100).trim(), url: text(args.url, 2000), sourceUrl: text(args.sourceUrl, 2000), weight: args.weight === undefined ? '400' : text(args.weight, 20), style: (args.style ?? 'normal') as DesignFont['style'] };
  validateFontMetadata(metadata);
  const result = record(await invoke('designs_fetch_font', { url: metadata.url }));
  signal.throwIfAborted();
  const font = { ...metadata, id: result.id, dataURL: result.dataURL } as DesignFont;
  validateDesignFont(font);
  // A signature alone cannot prove a usable font. Decode it before committing.
  await new FontFace('Build font import check', `url(${font.dataURL})`, { weight: font.weight, style: font.style }).load().catch(() => { throw new Error('The downloaded file could not be decoded as a font. Choose a direct font-file URL.'); });
  signal.throwIfAborted();
  const operation: DesignOperation = { type: 'import-font', font };
  const next = applyDesignOperation(design, operation);
  if (new TextEncoder().encode(JSON.stringify(next, null, 2)).byteLength > 10 * 1024 * 1024) throw new Error('Design exceeds 10 MB. Use a smaller WOFF2 font or fewer font files.');
  return operation;
}
