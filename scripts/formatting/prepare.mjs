// Build-time provisioning only. Formatting never downloads or invokes this script.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const lock = JSON.parse(await readFile(join(root, 'src-tauri/formatting/manifest.json'), 'utf8'));
const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)?.[1];
const target = process.argv.slice(2).find(arg => !arg.startsWith("--")) || process.env.TAURI_ENV_TARGET_TRIPLE || host;
const binary = lock.binaries[target];
if (!binary) throw new Error(`No pinned dprint binary for ${target}.`);
const hash = (data, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(data).digest(encoding);
async function provision(artifact, destination, executable = false) {
  try {
    if (hash(await readFile(destination)) === artifact.sha256) return;
  } catch { /* Not provisioned yet. */ }
  if (process.argv.includes('--offline')) throw new Error(`Missing or altered artifact: ${destination}`);
  const response = await fetch(artifact.url);
  if (!response.ok) throw new Error(`Download failed: ${artifact.url} (${response.status})`);
  const archive = Buffer.from(await response.arrayBuffer());
  const [algorithm, integrity] = artifact.integrity.split('-');
  if (hash(archive, algorithm, 'base64') !== integrity) throw new Error(`Package checksum mismatch: ${artifact.url}`);
  const temporary = await mkdtemp(join(tmpdir(), 'omb-dprint-'));
  try {
    const archivePath = join(temporary, 'package.tgz');
    await writeFile(archivePath, archive);
    // Read a single pinned member to stdout, never extract archive paths to disk.
    const content = execFileSync('tar', ['-xOzf', archivePath, artifact.member], { maxBuffer: 100 * 1024 * 1024 });
    if (hash(content) !== artifact.sha256) throw new Error(`Artifact checksum mismatch: ${artifact.member}`);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
    if (executable) await chmod(destination, 0o755);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
const executable = join(root, `src-tauri/binaries/dprint-${target}${target.includes('windows') ? '.exe' : ''}`);
await provision(binary, executable, true);
for (const plugin of lock.plugins) await provision(plugin, join(root, `src-tauri/formatting/plugins/${plugin.id}.wasm`));
console.log(`Verified dprint ${binary.version} and ${lock.plugins.length} offline WASM plugins for ${target}.`);

// Tauri signs externalBin helpers with the app's entitlements. Stage a separate
// signed copy via macOS.files so only dprint receives Wasmtime's exception.
if (process.argv.includes('--sign-macos')) {
  if (process.platform !== 'darwin' || !target.endsWith('-apple-darwin')) throw new Error('Expected a macOS formatter target.');
  const identity = process.env.APPLE_SIGNING_IDENTITY?.trim() || '-';
  const signed = join(dirname(executable), 'dprint-macos-signed');
  await copyFile(executable, signed);
  execFileSync('/usr/bin/codesign', [
    '--force', '--sign', identity, '--options', 'runtime', identity === '-' ? '--timestamp=none' : '--timestamp',
    '--entitlements', join(root, 'src-tauri/formatting/Entitlements.plist'), signed,
  ], { stdio: 'inherit' });
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', signed]);
}
