// Keep the canvas font registration separate from the application UI's font stack.
export const bundledDesignFont = 'Build Design Inter';
const genericFamilies = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded']);
export function designFontFamilies(value = 'sans-serif') {
  return value.split(',').map(family => family.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
}
export function designFontFamily(value = 'sans-serif', aliases: Record<string, string> = {}) {
  const families = designFontFamilies(value);
  const resolved = families.map(family => Object.prototype.hasOwnProperty.call(aliases, family.toLowerCase()) ? JSON.stringify(aliases[family.toLowerCase()]) : family.toLowerCase() === 'inter' ? `"${bundledDesignFont}"` : genericFamilies.has(family.toLowerCase()) ? family.toLowerCase() : JSON.stringify(family));
  if (!families.some(family => genericFamilies.has(family.toLowerCase()))) resolved.push('sans-serif');
  return resolved.join(', ');
}

/** Report actual font availability, not just the authored CSS family string. */
export function inspectDesignFont(family: string, weight: number, owner: Document, aliases: Record<string, string> = {}, style = 'normal') {
  const requested = designFontFamilies(family)[0] ?? 'sans-serif';
  const imported = Object.prototype.hasOwnProperty.call(aliases, requested.toLowerCase()) ? aliases[requested.toLowerCase()] : undefined;
  const resolved = imported ?? (requested.toLowerCase() === 'inter' ? bundledDesignFont : requested);
  if (genericFamilies.has(resolved.toLowerCase())) return { requested, resolved, available: true, source: 'system' };
  if (imported || resolved === bundledDesignFont) {
    const loaded = [...owner.fonts].some(face => face.family.replace(/^['"]|['"]$/g, '') === resolved && face.status === 'loaded');
    return { requested, resolved, available: loaded && owner.fonts.check(`${style} ${weight} 16px "${resolved}"`), source: imported ? 'imported' : 'bundled' };
  }
  // FontFaceSet.check alone returns true for unknown families. Compare glyph
  // metrics against multiple generics to detect silent fallback instead.
  const context = owner.createElement('canvas').getContext('2d');
  const sample = 'mmmmmmmmWWWWiiii0123456789';
  const available = !!context && ['monospace', 'serif', 'sans-serif'].some(fallback => {
    context.font = `${style} ${weight} 32px ${fallback}`; const baseline = context.measureText(sample).width;
    context.font = `${style} ${weight} 32px ${JSON.stringify(resolved)}, ${fallback}`;
    return Math.abs(context.measureText(sample).width - baseline) > 0.01;
  });
  return { requested, resolved, available, source: 'local', ...(available ? {} : { issue: 'Requested font is unavailable; a fallback is rendering. Import the requested font or choose an available font.' }) };
}
