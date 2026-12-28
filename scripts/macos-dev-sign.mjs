// Local developer tooling only. The signing private key stays in macOS Keychain.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const metadata = new URL('../.macos-signing.local', import.meta.url);
const identifier = 'com.oneminutestack.build.development';
function fail(message) { console.error(message); process.exit(1); }
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} failed. Check the selected signing identity in Keychain Access.`);
  return result.stdout + result.stderr;
}
function savedIdentity() {
  try { return JSON.parse(readFileSync(metadata, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
try {
  if (process.platform !== 'darwin') fail('This development signing setup is only for macOS.');
  const identities = [...run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'])
    .matchAll(/\b([A-F0-9]{40}) "((?:Apple Development|Mac Developer|Developer ID Application): [^"]+)"/g)]
    .map(([, fingerprint, name]) => ({ fingerprint, name }));
  const saved = savedIdentity();
  if (process.argv[2] === '--setup') {
    const requested = process.env.BUILD_DEV_SIGNING_IDENTITY?.trim();
    const selected = requested
      ? identities.find(item => item.name === requested || item.fingerprint === requested)
      : saved ? identities.find(item => item.fingerprint === saved.fingerprint)
      : identities.length === 1 ? identities[0] : null;
    if (!selected) fail('Create an Apple Development certificate in Xcode → Settings → Accounts → Manage Certificates. If multiple identities exist, select one with BUILD_DEV_SIGNING_IDENTITY. Self-signed certificates do not preserve login Keychain access across rebuilds.');
    writeFileSync(metadata, JSON.stringify({ ...selected, team: saved?.team }) + '\n', { mode: 0o600 });
    console.log('Development signing identity selected. Run pnpm tauri dev.');
  } else {
    const binary = process.argv[2];
    if (!binary || !saved || !identities.some(item => item.fingerprint === saved.fingerprint)) {
      fail('Run pnpm dev:macos:setup once to select a stable Apple Development signing identity.');
    }
    run('/usr/bin/codesign', ['--force', '--sign', saved.fingerprint, '--identifier', identifier, '--timestamp=none', binary]);
    run('/usr/bin/codesign', ['--verify', '--strict', binary]);
    const team = run('/usr/bin/codesign', ['-d', '--verbose=4', binary]).match(/^TeamIdentifier=([A-Z0-9]+)$/m)?.[1];
    if (!team || (saved.team && saved.team !== team)) fail('The signing Team ID changed. Restore the previous identity before starting Build; its installation credential was not reset.');
    if (!saved.team) writeFileSync(metadata, JSON.stringify({ ...saved, team }) + '\n', { mode: 0o600 });
  }
} catch (error) { fail(error.message); }
