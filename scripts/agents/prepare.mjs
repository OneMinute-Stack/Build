import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const outdir = new URL('../../src-tauri/agents/', import.meta.url);
await mkdir(outdir, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('./claude-bridge.mjs', import.meta.url))],
  outfile: fileURLToPath(new URL('claude-bridge.mjs', outdir)),
  bundle: true, platform: 'node', format: 'esm', target: 'node18',
  packages: 'bundle', legalComments: 'eof',
  banner: { js: 'import { createRequire as buildCreateRequire } from "node:module"; const require = buildCreateRequire(import.meta.url);' },
});
const license = await readFile(new URL('../../node_modules/@anthropic-ai/claude-agent-sdk/README.md', import.meta.url), 'utf8');
await writeFile(new URL('CLAUDE-SDK-NOTICE.md', outdir), license);
console.log('Prepared official Claude Agent SDK transport.');
await build({
  entryPoints: [fileURLToPath(new URL('./youtube-transcript-cli.mjs', import.meta.url))],
  outfile: fileURLToPath(new URL('youtube-transcript.mjs', outdir)),
  bundle: true, platform: 'node', format: 'esm', target: 'node18', legalComments: 'eof',
});
await writeFile(new URL('YOUTUBE-TRANSCRIPT-NOTICE.md', outdir), (await readFile(new URL('./YOUTUBE-TRANSCRIPT-NOTICE.md', import.meta.url), 'utf8')) + '\n\n' + (await readFile(new URL('../../node_modules/youtube-transcript/README.md', import.meta.url), 'utf8')));
console.log('Prepared local YouTube caption extractor.');

await build({
  entryPoints: ['install-provider.mjs', 'run-attached.mjs'].map(name => fileURLToPath(new URL(name, import.meta.url))),
  outdir: fileURLToPath(outdir), outExtension: { '.js': '.mjs' },
  bundle: true, platform: 'node', format: 'esm', target: 'node22',
});
