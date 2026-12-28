import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { newest, releaseFiles, releaseMode, setVersion } from '../../scripts/github-release.mjs';
import { releaseVersion } from '../../scripts/release-updates.mjs';

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'build-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('The signing job identifies missing settings without printing key material', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import { buildRelease } from './scripts/release-updates.mjs'; buildRelease('');"], {
    encoding: 'utf8',
    env: { GITHUB_ACTIONS: 'true', BUILD_UPDATER_PUBLIC_KEY: 'fixture-key', TAURI_SIGNING_PRIVATE_KEY: ' ' },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Error: Missing updater settings: TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD\./);
  assert.doesNotMatch(result.stderr, /fixture-key/);
});

test('An OS can ship and retry independently without downgrading another OS', () => {
  const tags = ['windows-v0.1.9', 'windows-v0.1.10', 'linux-v0.1.2'];
  const options = { tags, os: 'linux', version: '0.1.3' };
  assert.equal(newest('windows', tags), '0.1.10');
  assert.equal(releaseMode(options), 'skip');
  assert.equal(releaseMode({ ...options, tags: [] }), 'skip');
  assert.equal(releaseMode({ ...options, publish: true }), 'publish');
  assert.equal(releaseMode({ ...options, os: 'windows', publish: true }), 'skip');
  assert.equal(releaseMode({ ...options, os: 'macos', tags: [], publish: true }), 'skip');
  assert.equal(releaseMode({ ...options, tags: [], publish: true }), 'publish');
  assert.equal(releaseMode({ ...options, manual: true }), 'signed');
  assert.equal(releaseMode({ ...options, manual: true, publish: true }), 'publish');
  assert.throws(() => releaseMode({ ...options, version: '0.1.2', manual: true, publish: true }), /higher/);
  assert.throws(() => releaseMode({ ...options, os: 'unknown' }), /Choose/);
});

test('Only an increase in the desktop version starts an automatic release', t => {
  const output = join(temporary(t), 'output');
  const check = (previous, version) => {
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, ['scripts/github-release.mjs', 'bump', previous], {
      env: { GITHUB_OUTPUT: output, RELEASE_VERSION: version }, encoding: 'utf8',
    });
    return [result.status, readFileSync(output, 'utf8').trim()];
  };
  assert.deepEqual(check('0.1.0', '0.1.1'), [0, 'increased=true']);
  assert.deepEqual(check('0.1.9', '0.1.10'), [0, 'increased=true']);
  assert.deepEqual(check(releaseVersion(), ''), [0, 'increased=false']);
  assert.deepEqual(check('0.2.0', '0.1.10'), [0, 'increased=false']);
  assert.deepEqual(check('invalid', '0.1.1'), [1, '']);
  assert.deepEqual(check('0.1.0', '0.1.1-beta'), [1, '']);
});

test('Manual releases use the selected version throughout the runner checkout', t => {
  const dir = temporary(t);
  const original = releaseVersion();
  for (const file of ['package.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json']) {
    cpSync(new URL('../../' + file, import.meta.url), join(dir, file));
  }
  for (const invalid of ['v1.2.3', '1.02.3', '1.2.3-beta', '1.2.3\nother=1']) {
    assert.throws(() => setVersion(dir, invalid), /X.Y.Z/);
  }
  setVersion(dir, '2.3.4');
  assert.equal(releaseVersion(dir), '2.3.4');
  assert.equal(releaseVersion(), original);
});

test('The landing page sends each download to its own published release and rejects foreign assets', async t => {
  const dir = temporary(t);
  const config = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url)));
  const [endpoint] = config.plugins.updater.endpoints;
  const load = async file => {
    const bundle = await build({ entryPoints: [file], bundle: true, platform: 'node', format: 'esm', write: false });
    return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  };
  const { GET } = await load('landing/app/download/[filename]/route.ts');
  const { installers } = await load('landing/app/downloads.ts');
  const repo = 'https://github.com/OneMinute-Stack/Build';
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected feed'); });
  const download = async filename => (await GET(null, { params: Promise.resolve({ filename }) })).headers.get('location');
  for (const [os, id, version, types] of [
    ['windows', 'windows-x86_64', '0.1.10', { nsis: '.exe' }],
    ['linux', 'linux-x86_64', '0.1.3', { appimage: '.AppImage', deb: '.deb' }],
    ['macos', 'darwin-aarch64', '0.2.0', { app: '.app.tar.gz' }],
  ]) {
    const [target, arch] = id.split('-');
    const path = join(dir, `latest-${id}.json`);
    const manifest = { version, platforms: {} };
    if (os === 'macos') writeFileSync(join(dir, `OneMinute-Build-${id}.dmg`), 'disk image');
    for (const [kind, suffix] of Object.entries(types)) {
      const name = `OneMinute-Build-${id}${suffix}`;
      const key = `${id}-${kind}`;
      const url = `${repo}/releases/download/${os}-v${version}/${name}`;
      manifest.platforms[key] = { url, signature: 'fixture' };
      writeFileSync(join(dir, name), 'installer');
      if (os === 'macos') continue;
      assert.ok(installers.some(({ href }) => href === '/download/' + name));
      fetch.mock.mockImplementation(async () => Response.json(manifest));
      assert.equal(await download(name), url);
      assert.equal(fetch.mock.calls.at(-1).arguments[0], endpoint.replaceAll('{{target}}', target).replace('{{arch}}', arch));
      fetch.mock.mockImplementation(async () => Response.json({ version, platforms: { [key]: { url: 'https://example.org' } } }));
      assert.equal(await download(name), repo + '/releases');
    }
    writeFileSync(path, JSON.stringify(manifest));
    assert.equal(releaseFiles(dir, os, version).length, os === 'windows' ? 2 : 3);
    assert.throws(() => releaseFiles(dir, os, '99.99.99'), /Wrong version/);
    Object.values(manifest.platforms)[0].url = repo + '/releases/download/other-v1.0.0/fake';
    writeFileSync(path, JSON.stringify(manifest));
    assert.throws(() => releaseFiles(dir, os, version), /mismatched/);
  }
  assert.equal((await GET(null, { params: Promise.resolve({ filename: 'unknown.exe' }) })).status, 404);
});
