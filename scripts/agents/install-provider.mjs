// Run only on Connect. Install native platform packages without running npm lifecycle scripts.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod } from 'node:fs/promises';
import { get } from 'node:https';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import providers from './providers.json' with { type: 'json' };

const [provider, executable] = process.argv.slice(2);
const artifact = providers[provider]?.packages[process.platform + '-' + process.arch];
if (!artifact) throw Error('Unsupported provider platform');
const windows = process.platform === 'win32';
const tar = windows ? join(process.env.SystemRoot, 'System32', 'tar.exe')
  : existsSync('/usr/bin/tar') ? '/usr/bin/tar' : '/bin/tar';
// Rust owns the per-install temporary directory and publishes only on success.
const staging = process.cwd();
const archive = join(staging, 'provider.tgz');
const response = await new Promise((resolve, reject) => {
  get(artifact.url, { signal: AbortSignal.timeout(240000) }, resolve).on('error', reject);
});
if (response.statusCode !== 200) {
  response.destroy();
  throw Error('Provider download failed');
}
const hash = createHash('sha512');
let size = 0;
await pipeline(response, async function* (source) {
  for await (const chunk of source) {
    size += chunk.length;
    if (size > 300 * 1024 * 1024) throw Error('Unexpected archive size');
    hash.update(chunk);
    yield chunk;
  }
}, createWriteStream(archive, { flags: 'wx' }));
if ('sha512-' + hash.digest('base64') !== artifact.integrity) throw Error('Invalid provider checksum');
execFileSync(tar, ['-xzf', archive, '-C', staging], { timeout: 60000, windowsHide: true });
const root = join(staging, 'package');
const cli = join(root, executable);
await chmod(cli, 0o755);
const version = execFileSync(cli, ['--version'], {
  cwd: root, timeout: 15000, windowsHide: true, encoding: 'utf8',
  env: { ...process.env, CODEX_HOME: join(staging, 'codex-home'), CLAUDE_CONFIG_DIR: join(staging, 'claude-home') },
});
if (!version.includes(providers[provider].version)) throw Error('Unexpected provider version');
