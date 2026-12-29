// Puts the scripted Codex and Claude where Build keeps its managed agents.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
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
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const emails = { codex: 'codex@example.com', claude: 'claude@example.com' };

export async function installAgents(directory, data, { connected = ['codex', 'claude'], installed = ['codex', 'claude'] } = {}, services) {
  const state = join(directory, 'agents');
  await mkdir(join(state, 'held'), { recursive: true });
  const versions = JSON.parse(await readFile(join(root, 'scripts', 'agents', 'providers.json'), 'utf8'));
  const place = async (name, folder, script = name) => {
    const cli = join(folder, name + exe);
    await mkdir(dirname(cli), { recursive: true });
    await copyFile(agentLauncher, cli);
    await chmod(cli, 0o755);
    await writeFile(join(dirname(cli), 'agent.json'), JSON.stringify({ node: process.execPath, script: fileURLToPath(new URL(`./${script}.mjs`, import.meta.url)), state }));
  };
  const inside = (name, folder) => name === 'claude' ? folder : join(folder, 'vendor', triple.replace('linux-gnu', 'linux-musl'), 'bin');
  const managed = (name, version = versions[name].version) => place(name, inside(name, join(data, 'providers', `${name}-${version}-${triple}`)));
  for (const name of installed) await managed(name);
  // Build has to download the others. Offer them the way the official registry does.
  const packages = {};
  for (const name of ['codex', 'claude'].filter(name => !installed.includes(name))) {
    const folder = join(state, 'packages', name), archive = folder + '.tgz';
    await place(name, inside(name, join(folder, 'package')));
    await writeFile(join(folder, 'package', 'filling'), randomBytes(3 << 20));
    execFileSync(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-czf', archive, '-C', folder, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const bytes = services.state.packages[name + '.tgz'] = await readFile(archive);
    packages[name] = { version: versions[name].version, url: `${services.backend}/packages/${name}.tgz`, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      vendor: name === 'codex' ? { archive: sha256(bytes) } : { program: sha256(await readFile(agentLauncher)) } };
  }
  await writeFile(join(directory, 'packages.json'), JSON.stringify(packages));
  const file = join(state, 'accounts.json');
  const accounts = () => JSON.parse(readFileSync(file, 'utf8'));
  await writeFile(file, JSON.stringify(Object.fromEntries(['codex', 'claude'].map(name => [name, { connected: connected.includes(name) }]))));
  const requests = () => { const log = join(state, 'requests.jsonl'); return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; };
  const started = name => { const log = join(state, 'processes.jsonl'); return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ agent }) => agent === name) : []; };
  return {
    state, accounts, requests, place, managed,
    /** What the agent does when a message contains `when`. See play.mjs for the steps. */
    script: async scenes => replaceFile(join(state, 'scenes.json'), JSON.stringify(scenes)),
    setAccount: async (name, value) => replaceFile(file, JSON.stringify({ ...accounts(), [name]: { ...accounts()[name], ...value } })),
    /** Let a scene waiting at { hold: name } continue. */
    release: name => writeFile(join(state, 'held', name), ''),
    hold: name => rm(join(state, 'held', name), { force: true }),
    /** Every scripted agent that was ever started, as its arguments. */
    started: name => started(name).map(({ args }) => args.join(' ')),
    /** The ones that are still running. */
    running: name => started(name).filter(({ pid }) => { try { return process.kill(pid, 0); } catch { return false; } }).map(({ args }) => args.join(' ')),
    /** Agents that opened a console window on the user's screen. Only Windows does this. */
    windows: () => existsSync(join(state, 'windows.txt')) ? readFileSync(join(state, 'windows.txt'), 'utf8').trim().split('\n') : [],
    log: () => requests().map(entry => JSON.stringify(entry).slice(0, 2000)).join('\n'),
  };
}
