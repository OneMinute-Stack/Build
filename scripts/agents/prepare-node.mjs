// Official Node LTS distributions and SHASUMS256.txt, pinned per Tauri target.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { version, releases } from '../../src-tauri/devices/node-releases.mjs';
const target = process.env.TAURI_ENV_TARGET_TRIPLE || execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)[1];
if (!releases[target]) throw new Error('Unsupported Node target: ' + target);
const [platform, hash] = releases[target];
const windows = platform.startsWith('win-');
const folder = 'node-' + version + '-' + platform;
const name = folder + (windows ? '.zip' : '.tar.gz');
const root = fileURLToPath(new URL('../../src-tauri/', import.meta.url));
const binaries = join(root, 'binaries');
await mkdir(binaries, { recursive: true });
await mkdir(join(root, 'agents'), { recursive: true });
const archive = join(binaries, name);
const verified = data => createHash('sha256').update(data).digest('hex') === hash;
if (!verified(await readFile(archive).catch(() => Buffer.alloc(0)))) {
  const response = await fetch('https://nodejs.org/dist/' + version + '/' + name);
  if (!response.ok) throw new Error('Node download failed: ' + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (!verified(data)) throw new Error('Node archive checksum mismatch');
  await writeFile(archive, data);
}
const extract = member => execFileSync('tar', [windows ? '-xOf' : '-xzOf', archive, folder + '/' + member], { maxBuffer: 200 * 1024 * 1024 });
const binary = join(binaries, 'build-node-' + target + (windows ? '.exe' : ''));
await writeFile(binary, extract(windows ? 'node.exe' : 'bin/node'));
await chmod(binary, 0o755);
await writeFile(join(root, 'agents/NODE-NOTICE.md'), extract('LICENSE'));
