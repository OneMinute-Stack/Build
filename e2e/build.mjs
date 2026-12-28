// Builds the interface and a test copy of the app into src-tauri/target/e2e.
// The test copy has its own identity and contains the bridge in src-tauri/src/e2e.rs.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { root, target, exe } from './lib/paths.mjs';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed.`);
}
const node = (...args) => run(process.execPath, args);

export function buildApp() {
  node('scripts/formatting/prepare.mjs');
  node('scripts/agents/prepare-node.mjs');
  node('scripts/agents/prepare.mjs');
  node('scripts/licenses/prepare.mjs');
  node('scripts/creative/build.mjs');
  node('scripts/prepare-excalidraw.mjs');
  node('node_modules/typescript/bin/tsc');
  node('node_modules/vite/bin/vite.js', 'build', '--logLevel', 'warn', '--outDir', join(target, 'frontend'), '--emptyOutDir');
  // The bundled interface replaces the development server, as in production.
  const config = { identifier: 'com.oneminutestack.build.e2e', build: { devUrl: null, frontendDist: 'target/e2e/frontend' } };
  run('cargo', ['build', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--features', 'e2e', '--bin', 'oneminute-build', '--example', 'e2e-agent'], {
    env: {
      ...process.env, CARGO_TARGET_DIR: target, TAURI_CONFIG: JSON.stringify(config),
      PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(delimiter),
    },
  });
  return { app: join(target, 'debug', `oneminute-build${exe}`), agent: join(target, 'debug', 'examples', `e2e-agent${exe}`) };
}
if (process.argv[1] === import.meta.filename) buildApp();
