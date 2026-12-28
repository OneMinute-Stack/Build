// Windows opens a console window for every program that Build starts, unless it is
// told not to. Journeys also fail when an agent gets such a window.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { agentLauncher, root } from '../lib/paths.mjs';

const sources = (folder, ending) => readdirSync(join(root, folder), { recursive: true }).filter(name => name.endsWith(ending))
  .map(name => join(root, folder, name)).map(path => [relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8').replaceAll('\r', '')]);

test('The app starts every program without a window', () => {
  const direct = sources('src-tauri/src', '.rs').filter(([name]) => name !== 'src-tauri/src/background.rs' && !name.endsWith('/tests.rs')).flatMap(([name, text]) =>
    // Programs with an absolute Unix path never run on Windows.
    [...text.split('#[cfg(test)]\nmod ')[0].matchAll(/\bCommand::new\((?!\s*"\/)/g)].map(({ index }) => `${name}:${text.slice(0, index).split('\n').length}`));
  assert.deepEqual(direct, [], 'Use crate::background instead of Command::new.');
});

test('The bundled helpers start every program without a window', () => {
  const files = [...sources('scripts/agents', '.mjs').filter(([name]) => !/\/(prepare|pin)[\w-]*\.mjs$/.test(name)), ...sources('src-tauri/devices', '.mjs').filter(([name]) => !/node_modules|\/ios-/.test(name))];
  for (const [name, text] of files) {
    const starts = text.match(/\b(?:spawn|spawnSync|execFileSync|execSync|fork)\(|\bpromisify\(execFile\)\)?\(/g)?.length ?? 0;
    assert.equal(text.match(/windowsHide: true/g)?.length ?? 0, starts, `${name} starts a program without windowsHide.`);
  }
});

test('The journeys can tell whether a console window opened', { skip: process.platform !== 'win32' && 'only Windows opens them' }, () => {
  const window = (how, options) => spawnSync(agentLauncher, [how], { stdio: 'ignore', ...options }).status;
  assert.equal(window('--console-window', { windowsHide: true }), 0);
  // The agent worker has no console, like this one. Windows then opens one for its programs.
  assert.equal(window('--start-another', { detached: true }), 1);
});
