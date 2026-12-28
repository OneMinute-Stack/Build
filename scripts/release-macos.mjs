// Publisher-only checks. Signing credentials are used by Tauri, never the app.
import { spawnSync } from 'node:child_process';
import { buildRelease } from './release-updates.mjs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (process.platform !== 'darwin') fail('Build the macOS release on a Mac.');
const identity = process.env.APPLE_SIGNING_IDENTITY?.trim();
if (!identity?.startsWith('Developer ID Application: ')) {
  fail('Set APPLE_SIGNING_IDENTITY to your Developer ID Application certificate name. Ad hoc signing is not supported by this release command.');
}
const certificates = spawnSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
const installed = [...(certificates.stdout ?? '').matchAll(/"(Developer ID Application: [^"]+)"/g)].map(match => match[1]);
if (certificates.status !== 0 || !installed.includes(identity)) {
  fail('The selected Developer ID Application certificate and private key must be installed in the signing Mac’s Keychain.');
}
const configured = names => names.every(name => process.env[name]?.trim());
if (!configured(['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID'])
  && !configured(['APPLE_API_KEY', 'APPLE_API_ISSUER', 'APPLE_API_KEY_PATH'])) {
  fail('Configure Tauri’s Apple notarization credentials in the release environment. See the macOS production release section in README.md.');
}

process.env.APPLE_SIGNING_IDENTITY = identity;
buildRelease('app,dmg');
