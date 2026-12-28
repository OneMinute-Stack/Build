export type LanguageConfig = { baseUrl: string; paths: Record<string, string[]> };

export function normalizePath(path: string): string | undefined {
  const result: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!result.length) return; result.pop(); }
    else result.push(part);
  }
  return result.join('/');
}

export function importCandidates(from: string, specifier: string, config: LanguageConfig): string[] {
  const bases: string[] = [];
  if (specifier.startsWith('.')) bases.push(`${from.split('/').slice(0, -1).join('/')}/${specifier}`);
  else {
    const aliases = Object.keys(config.paths).sort((a, b) => b.replace('*', '').length - a.replace('*', '').length);
    for (const alias of aliases) {
      const [prefix, suffix = ''] = alias.split('*');
      const wildcard = alias.includes('*');
      if (wildcard ? specifier.startsWith(prefix) && specifier.endsWith(suffix) : specifier === alias) {
        const matched = wildcard ? specifier.slice(prefix.length, specifier.length - suffix.length) : '';
        bases.push(...config.paths[alias].map(target => target.replace('*', matched)));
        break;
      }
    }
    if (config.baseUrl) bases.push(`${config.baseUrl}/${specifier}`);
  }
  const candidates: string[] = [];
  for (const base of bases) {
    const path = normalizePath(base);
    if (!path || path.split('/').includes('node_modules')) continue;
    // TypeScript resolves explicit JS extensions back to their source TS files too.
    if (/\.[cm]?jsx?$/.test(path)) {
      const stem = path.replace(/\.[cm]?jsx?$/, '');
      candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.d.ts`);
    }
    candidates.push(path);
    for (const extension of ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json']) candidates.push(path + extension);
    for (const extension of ['.ts', '.tsx', '.d.ts', '.js', '.jsx']) candidates.push(`${path}/index${extension}`);
  }
  return [...new Set(candidates)];
}

export function importReferences(content: string): { specifier: string; start: number; end: number }[] {
  const result: { specifier: string; start: number; end: number }[] = [];
  const pattern = /\b(?:import|export)\s+(?:[^;"'`]*?\bfrom\s*)?["']([^"'\r\n]+)["']|\b(?:import|require)\s*\(\s*["']([^"'\r\n]+)["']\s*\)/g;
  for (const match of content.matchAll(pattern)) {
    const specifier = match[1] ?? match[2];
    const start = match.index! + match[0].lastIndexOf(specifier);
    result.push({ specifier, start, end: start + specifier.length });
  }
  return result;
}

export function importedModules(content: string): string[] {
  return [...new Set(importReferences(content).map(reference => reference.specifier))];
}
