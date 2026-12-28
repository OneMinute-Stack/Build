// Puts the scripted Codex and Claude where Build keeps its managed agents.
import { chmod, copyFile, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentLauncher, exe, root } from '../lib/paths.mjs';
import { replaceFile } from './replace.mjs';

const triple = {
  'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-gnu', 'linux-arm64': 'aarch64-unknown-linux-gnu',
}[`${process.platform}-${process.arch}`];
export const emails = { codex: 'codex@example.com', claude: 'claude@example.com' };

export async function installAgents(directory, data, { connected = ['codex', 'claude'], installed = ['codex', 'claude'] } = {}) {
  const state = join(directory, 'agents');
  await mkdir(join(state, 'held'), { recursive: true });
  const versions = JSON.parse(await readFile(join(root, 'scripts', 'agents', 'providers.json'), 'utf8'));
  for (const name of installed) {
    const folder = join(data, 'providers', `${name}-${versions[name].version}-${triple}`);
    const cli = name === 'claude' ? join(folder, 'claude' + exe) : join(folder, 'vendor', triple.replace('linux-gnu', 'linux-musl'), 'bin', 'codex' + exe);
    await mkdir(dirname(cli), { recursive: true });
    await copyFile(agentLauncher, cli);
    await chmod(cli, 0o755);
    await writeFile(join(dirname(cli), 'agent.json'), JSON.stringify({ node: process.execPath, script: fileURLToPath(new URL(`./${name}.mjs`, import.meta.url)), state }));
  }
  const file = join(state, 'accounts.json');
  const accounts = () => JSON.parse(readFileSync(file, 'utf8'));
  await writeFile(file, JSON.stringify(Object.fromEntries(['codex', 'claude'].map(name => [name, { connected: connected.includes(name) }]))));
  const requests = () => { const log = join(state, 'requests.jsonl'); return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; };
  return {
    state, accounts, requests,
    /** What the agent does when a message contains `when`. See play.mjs for the steps. */
    script: async scenes => replaceFile(join(state, 'scenes.json'), JSON.stringify(scenes)),
    setAccount: async (name, value) => replaceFile(file, JSON.stringify({ ...accounts(), [name]: { ...accounts()[name], ...value } })),
    /** Let a scene waiting at { hold: name } continue. */
    release: name => writeFile(join(state, 'held', name), ''),
    hold: name => rm(join(state, 'held', name), { force: true }),
    log: () => requests().map(entry => JSON.stringify(entry).slice(0, 2000)).join('\n'),
  };
}
