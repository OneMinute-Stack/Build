import { build } from 'vite';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
await build({ configFile: false, root, publicDir: false, logLevel: 'warn', build: { outDir: 'src/services/designs/creative/generated', emptyOutDir: true, minify: true, rolldownOptions: { output: { banner: '/* Paper Shaders 0.0.84 (Apache-2.0), COBE 2.2.0 (MIT). See /licenses/paper-shaders/LICENSE, NOTICE and /licenses/cobe/LICENSE. */' } }, lib: { entry: `${root}src/services/designs/creative/runtime.ts`, name: 'BuildCreative', formats: ['iife'], fileName: () => 'runtime.js' } } });
