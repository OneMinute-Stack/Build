// Every native command must be used by at least one passing journey, so a new
// feature cannot ship without a test.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { reports, root } from './paths.mjs';

/** Commands no test can use, and why. Keep this short. */
export const untestable = {
  ...(process.platform === 'darwin' && { shortcut_context: 'only Windows and Linux need it' }),
  meshy_balance: 'needs a paid external account', meshy_upload: 'needs a paid external account', meshy_generate: 'needs a paid external account',
  meshy_progress: 'needs a paid external account', meshy_download: 'needs a paid external account', design_model_read: 'reads models made by the paid service',
};

export function offered() {
  const source = readFileSync(join(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  const list = /generate_handler!\[([^\]]*)\]/.exec(source)?.[1];
  if (!list) throw new Error('Could not find the command list in src-tauri/src/lib.rs.');
  return list.replace(/\/\/.*$/gm, '').split(',').map(name => name.trim().split('::').at(-1)).filter(Boolean);
}
export function used() {
  const folder = join(reports, 'commands');
  return new Set(existsSync(folder) ? readdirSync(folder).flatMap(name => readFileSync(join(folder, name), 'utf8').split('\n')).filter(Boolean) : []);
}
/** What is wrong with the coverage, as sentences. */
export function gaps(commands = offered(), seen = used()) {
  return [
    ...commands.filter(name => !seen.has(name) && !(name in untestable)).map(name => `${name} is not used by any passing test. Add a step to e2e/specs that uses the feature. If one does, check that the command is listed in src-tauri/build.rs and src-tauri/capabilities/default.json.`),
    ...Object.keys(untestable).filter(name => !commands.includes(name)).map(name => `${name} no longer exists. Remove it from e2e/lib/coverage.mjs.`),
    ...Object.keys(untestable).filter(name => seen.has(name)).map(name => `${name} is tested now. Remove it from e2e/lib/coverage.mjs.`),
  ];
}
