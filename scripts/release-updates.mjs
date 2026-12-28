// Tauri signs the installers. Only the public key is embedded in the app.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyWindowsSignature, windowsSignCommand } from './windows-signing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const packages = {
  darwin: [['macos', 'app', '.app.tar.gz']],
  linux: [['appimage', 'appimage', '.AppImage'], ['deb', 'deb', '.deb']],
  win32: [['nsis', 'nsis', '.exe']],
};

function publicKeyId(pubkey) {
  const key = Buffer.from(pubkey, 'base64').toString().trim().split(/\r?\n/);
  if (key.length !== 2 || !key[0].includes('public key') || Buffer.from(key[1], 'base64').length !== 42) {
    throw new Error('BUILD_UPDATER_PUBLIC_KEY must contain the Tauri .pub file contents.');
  }
  return Buffer.from(key[1], 'base64').subarray(2, 10);
}

export function stageUpdates({ bundle, platform, arch, version, pubkey, started }) {
  const target = platform === 'win32' ? 'windows' : platform;
  const id = `${target}-${arch}`;
  const tag = `${target === 'darwin' ? 'macos' : target}-v${version}`;
  const output = join(bundle, 'updates', `v${version}`, id);
  const platforms = {};
  const key = publicKeyId(pubkey);
  mkdirSync(output, { recursive: true });
  for (const [folder, kind, suffix] of packages[platform]) {
    const dir = join(bundle, folder);
    const signatures = readdirSync(dir).filter(name => name.endsWith(suffix + '.sig') && statSync(join(dir, name)).mtimeMs >= started);
    if (signatures.length !== 1) throw new Error(`Expected one new signed ${kind} package in ${dir}.`);
    const signature = readFileSync(join(dir, signatures[0]), 'utf8').trim();
    const lines = Buffer.from(signature, 'base64').toString().split(/\r?\n/);
    if (!lines[2]?.endsWith('\tversion:' + version) || !key.equals(Buffer.from(lines[1], 'base64').subarray(2, 10))) {
      throw new Error(`Incorrect signing key or version for ${kind}.`);
    }
    const name = `OneMinute-Build-${id}${suffix}`;
    const installer = join(dir, signatures[0].slice(0, -4));
    if (platform === 'win32') verifyWindowsSignature(installer);
    copyFileSync(installer, join(output, name));
    platforms[`${id}-${kind}`] = { signature, url: `https://github.com/OneMinute-Stack/Build/releases/download/${tag}/${name}` };
  }
  if (platform === 'darwin') {
    const dir = join(bundle, 'dmg');
    const images = readdirSync(dir).filter(name => name.endsWith('.dmg') && statSync(join(dir, name)).mtimeMs >= started);
    if (images.length !== 1) throw new Error('Expected one new macOS disk image.');
    copyFileSync(join(dir, images[0]), join(output, `OneMinute-Build-${id}.dmg`));
  }
  writeFileSync(join(output, `latest-${id}.json`), JSON.stringify({ version, platforms }, null, 2) + '\n');
  return output;
}

// Nothing is packaged before every journey passes. On GitHub, e2e.yml has
// already run them on the target system.
function requireTests() {
  if (process.env.GITHUB_ACTIONS === 'true') return;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(TAURI_|APPLE_|AZURE_|WINDOWS_SIGNTOOL_)/i.test(name)));
  const { status } = spawnSync(process.execPath, ['e2e/run.mjs', '--build'], { cwd: root, stdio: 'inherit', env });
  if (status !== 0) throw new Error('The end-to-end tests must pass before a release. See e2e/README.md.');
}

export function releaseVersion(rootDir = root) {
  const { version } = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const tauri = JSON.parse(readFileSync(join(rootDir, 'src-tauri/tauri.conf.json'), 'utf8'));
  const cargo = readFileSync(join(rootDir, 'src-tauri/Cargo.toml'), 'utf8');
  const lock = readFileSync(join(rootDir, 'src-tauri/Cargo.lock'), 'utf8');
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || version !== tauri.version ||
    lock.match(/^name = "oneminute-build"\r?\nversion = "([^"]+)"/m)?.[1] !== version || cargo.match(/^version = "([^"]+)"/m)?.[1] !== version) {
    throw new Error('Use the same X.Y.Z version in package.json, tauri.conf.json, Cargo.toml and Cargo.lock.');
  }
  return version;
}

export function buildRelease(bundles) {
  const { platform, env } = process;
  const arch = { arm64: 'aarch64', x64: 'x86_64' }[process.arch];
  if (!packages[platform] || !arch) throw new Error('Unsupported release target.');
  const version = releaseVersion();
  const phase = platform === 'win32' && env.GITHUB_ACTIONS === 'true' && env.WINDOWS_RELEASE_PHASE;
  const required = ['BUILD_UPDATER_PUBLIC_KEY'];
  if (phase !== 'compile') {
    required.push('TAURI_SIGNING_PRIVATE_KEY');
    if (env.GITHUB_ACTIONS === 'true') required.push('TAURI_SIGNING_PRIVATE_KEY_PASSWORD');
  }
  const missing = required.filter(name => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing updater settings: ${missing.join(', ')}. See Signed desktop updates in DEVELOPMENT.md.`);
  const pubkey = env.BUILD_UPDATER_PUBLIC_KEY.trim();
  publicKeyId(pubkey);
  const config = { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey } } };
  if (platform === 'win32' && phase !== 'compile') config.bundle.windows = { signCommand: windowsSignCommand() };
  requireTests();
  const started = Date.now();
  const args = [phase === 'bundle' ? 'bundle' : 'build', '--ci', '--config', JSON.stringify(config)];
  if (phase === 'compile') args.push('--no-bundle', '--no-sign');
  else args.push('--bundles', bundles);
  if (phase !== 'bundle') args.push('--', '--locked');
  const result = spawnSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...args], {
    cwd: root, stdio: 'inherit', env: { ...env, BUILD_BACKEND_URL: 'https://api.oneminute.build' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  if (phase === 'compile') return;
  const bundle = join(root, 'src-tauri/target/release/bundle');
  const output = stageUpdates({ bundle, platform, arch, version, pubkey, started });
  console.log(`Staged signed ${platform} update files in ${output}.`);
}
