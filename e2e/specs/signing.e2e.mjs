// Run the real Tauri signing hook with a local stand-in for SignTool. No Azure
// credentials, certificate requests, installers or network access are needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { windowsSignCommand } from '../../scripts/windows-signing.mjs';

const metadata = {
  Endpoint: 'https://eus.codesigning.azure.net/',
  CodeSigningAccountName: 'test-account',
  CertificateProfileName: 'test-profile',
};

test('Windows signing rejects missing settings, invalid endpoints and missing tools', () => {
  // Each spec runs in a separate test process. Never read the publisher's local settings.
  process.env.GITHUB_ACTIONS = 'true';
  delete process.env.AZURE_SIGNING_METADATA;
  delete process.env.WINDOWS_SIGNTOOL_PATH;
  assert.throws(windowsSignCommand, /AZURE_SIGNING_METADATA/);
  process.env.AZURE_SIGNING_METADATA = JSON.stringify({ ...metadata, Endpoint: metadata.Endpoint + 'other' });
  assert.throws(windowsSignCommand, /regional Azure/);
  process.env.AZURE_SIGNING_METADATA = JSON.stringify(metadata);
  assert.throws(windowsSignCommand, /WINDOWS_SIGNTOOL_PATH/);
});

test('Windows signing timestamps and verifies every file and fails on a verification warning', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'Build signing test '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, 'OneMinute Build Setup.exe');
  const dlib = join(cwd, 'client library.dll');
  writeFileSync(file, 'fixture');
  writeFileSync(dlib, 'fixture');
  // Node runs the "sign" and "verify" scripts as the SignTool subcommands.
  writeFileSync(join(cwd, 'sign'), `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const path = args[args.indexOf('/dmdf') + 1];
    if (process.env.TAURI_SIGNING_PRIVATE_KEY || process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD) process.exit(1);
    fs.writeFileSync('signed.json', JSON.stringify({ args, path, config: JSON.parse(fs.readFileSync(path)) }));
  `);
  writeFileSync(join(cwd, 'verify'), `
    const fs = require('node:fs');
    if (!fs.existsSync('signed.json')) process.exit(1);
    fs.writeFileSync('verified.json', JSON.stringify(process.argv.slice(2)));
    if (process.env.TEST_WARNING) {
      console.log('AADSTS700024 private diagnostic detail');
      process.exit(2);
    }
  `);
  Object.assign(process.env, {
    WINDOWS_SIGNTOOL_PATH: process.execPath, AZURE_ARTIFACT_SIGNING_DLIB: dlib,
    AZURE_SIGNING_METADATA: JSON.stringify(metadata),
    TAURI_SIGNING_PRIVATE_KEY: 'fixture', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'fixture',
  });
  const { cmd, args } = windowsSignCommand();
  const invoke = warning => spawnSync(cmd, args.map(arg => arg === '%1' ? file : arg), {
    cwd, encoding: 'utf8', env: { ...process.env, TEST_WARNING: warning },
  });
  const result = invoke('');
  assert.equal(result.status, 0, result.stderr);
  const signed = JSON.parse(readFileSync(join(cwd, 'signed.json')));
  assert.deepEqual(signed.args, ['/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com',
    '/td', 'SHA256', '/dlib', dlib, '/dmdf', signed.path, file]);
  const { ExcludeCredentials, ...profile } = signed.config;
  assert.deepEqual(profile, metadata);
  assert.ok(ExcludeCredentials.includes('EnvironmentCredential') && !ExcludeCredentials.includes('AzureCliCredential'));
  assert.equal(existsSync(signed.path), false);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'verified.json'))), ['/pa', '/all', '/tw', '/v', file]);
  const warning = invoke('1');
  assert.notEqual(warning.status, 0);
  assert.match(warning.stderr, /AADSTS700024/);
  assert.doesNotMatch(warning.stderr, /private diagnostic detail/);
  assert.equal(existsSync(JSON.parse(readFileSync(join(cwd, 'signed.json'))).path), false);
});
