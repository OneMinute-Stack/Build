// Runs the end-to-end tests: node e2e/run.mjs [--build] [--live] [name…]
// --live runs the checks with the real Codex and Claude Code instead (see README.md).
// Each spec starts its own copies of Build, so several run at the same time.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { buildApp } from './build.mjs';
import { annotate } from './lib/annotate.mjs';
import { gaps, untestable } from './lib/coverage.mjs';
import { executable, reports, root } from './lib/paths.mjs';

const args = process.argv.slice(2), names = args.filter(arg => !arg.startsWith('--'));
if (args.includes('--build') || !existsSync(executable)) buildApp();
const live = args.includes('--live'), folder = join(root, 'e2e', live ? 'live' : 'specs');
const specs = readdirSync(folder).filter(file => file.endsWith('.e2e.mjs') && (!names.length || names.some(name => file.includes(name)))).sort();
if (!specs.length) { console.error('No test matches ' + names.join(', ')); process.exit(1); }
if (!live) rmSync(reports, { recursive: true, force: true });
const workers = Number(process.env.BUILD_E2E_WORKERS) || Math.min(4, Math.max(1, Math.floor(availableParallelism() / 3)));
// After every test and teardown hook completes, a leftover Windows pipe must
// not hold the runner open. Node still reports all failures and its exit code.
const exitFlags = process.platform === 'win32' && process.env.GITHUB_ACTIONS ? ['--test-force-exit'] : [];
const flags = ['--test', ...exitFlags, '--test-reporter=spec'];
let failed = false;
if (process.env.GITHUB_ACTIONS) {
  // A journey shares a running app across its steps. Retry the whole spec
  // once in isolation only for an unresponsive WebView, never an assertion.
  const run = async file => {
    const child = spawn(process.execPath, [...flags, join(folder, file)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    const code = await new Promise((resolve, reject) => child.once('close', resolve).once('error', reject));
    console.log(file, output);
    if (code === 0) return 'passed';
    annotate(file, output);
    return code === 1 && /Timed out after .*The page did not respond/.test(output) && !output.includes('AssertionError') ? 'timeout' : 'failed';
  };
  const queue = [...specs], retry = [];
  await Promise.all(Array.from({ length: workers }, async () => {
    while (queue.length) {
      const file = queue.shift();
      const result = await run(file);
      if (result === 'timeout') retry.push(file);
      if (result === 'failed') failed = true;
    }
  }));
  for (const file of retry) {
    console.warn(`::warning::WebView timeout. Retrying ${file} once on this runner.`);
    if (await run(file) !== 'passed') failed = true;
  }
} else {
  const { status } = spawnSync(process.execPath, [...flags, `--test-concurrency=${workers}`, ...specs.map(file => join(folder, file))], { stdio: 'inherit' });
  failed = status !== 0;
}
// Only a full, passing run can tell which features have no test.
if (!failed && !live && !names.length) {
  const problems = gaps();
  for (const problem of problems) console.error('✖ ' + problem);
  if (problems.length) failed = true;
  else console.log(`✔ Every native command is covered (${Object.keys(untestable).length} documented exceptions).`);
}
process.exit(failed ? 1 : 0);
