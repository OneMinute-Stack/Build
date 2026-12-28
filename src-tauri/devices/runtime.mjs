import { get } from 'node:https';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { downloadMeter } from './download-progress.mjs';
import { releases, version } from './node-releases.mjs';

export const windows = process.platform === 'win32';
export const exe = windows ? '.exe' : '';
export const report = message => process.stdout.write(JSON.stringify(message) + '\n');
export const progress = (label, download, details) => report({ progress: { label, download, ...details } });

// People should never have to know which tools Build uses, so their raw messages stay in the log.
const internal = /\b(?:pymobiledevice3|expo|device hub|serve-(?:emu|sim)|scrcpy|node(?:\.js|_modules)?|npm|python|uv|adb|traceback)\b/i;
const offline = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|dns error|error sending request/i;
export function plain(text) {
  if (offline.test(text)) return 'The download was interrupted. Check your internet connection, then try again.';
  if (!internal.test(text)) return text;
  console.error(text);
  return 'Something went wrong with the device tools. Try again.';
}
export const fail = error => report({ error: plain(error.message) });

export const present = async (path, minimum = 1) => {
  const file = await stat(path).catch(() => null);
  return file?.isFile() && file.size >= minimum || false;
};

const shutdown = new AbortController();
export function cancelSetup() {
  shutdown.abort();
}

export function run(file, args, { answer, timeout = 120_000, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, timeout, signal: shutdown.signal, ...options });
    let tail = '';
    const receive = data => {
      tail = (tail + data).slice(-32768);
      if (answer && !child.stdin.writableEnded) {
        const reply = answer(tail);
        if (reply !== undefined) child.stdin.end(reply);
      }
    };
    child.stdout.on('data', receive);
    child.stderr.on('data', receive);
    child.on('error', reject);
    child.stdin.on('error', () => {});
    if (!answer) child.stdin.end();
    child.on('close', (code, signal) => {
      if (code === 0) resolve(tail);
      else reject(new Error(tail.trim().slice(-400) || file + ' exited with ' + (signal || code)));
    });
  });
}

// The hardened Build sidecar runs with --jitless. Node's fetch parser needs WebAssembly.
function request(url, method = 'GET', redirects = 5) {
  return new Promise((resolve, reject) => {
    get(url, { method, signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(method === 'HEAD' ? 5000 : 600_000)]) }, response => {
      if (response.statusCode === 200) return resolve(response);
      response.resume();
      const location = response.headers.location;
      if (redirects && location && response.statusCode >= 300 && response.statusCode < 400) {
        return resolve(request(new URL(location, url), method, redirects - 1));
      }
      reject(new Error('Download failed (HTTP ' + response.statusCode + ').'));
    }).on('error', reject);
  });
}

export async function downloadSize(url) {
  const response = await request(url, 'HEAD');
  response.resume();
  return Number(response.headers['content-length']);
}

export async function download(url, hash, path, label) {
  progress(label);
  const response = await request(url);
  const digest = createHash('sha256');
  const size = Number(response.headers['content-length']);
  const measure = downloadMeter();
  let bytes = 0;
  progress(label, measure(0, size));
  const timer = setInterval(() => progress(label, measure(bytes, size)), 500);
  try {
    await pipeline(response, async function* (stream) {
      for await (const data of stream) {
        digest.update(data);
        bytes += data.length;
        yield data;
      }
    }, createWriteStream(path));
  } finally {
    clearInterval(timer);
  }
  if (digest.digest('hex') !== hash) throw new Error(label + ' failed verification. Try again.');
  progress(label, measure(bytes, bytes));
}

// `strip` drops leading folders from the archive, and `inner` keeps only that folder of it.
export async function unpack(url, hash, destination, label, { strip = 1, inner = '' } = {}) {
  const archive = destination + (url.endsWith('.zip') ? '.zip' : '.tar.gz');
  const staging = destination + '.partial';
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  try {
    await download(url, hash, archive, label);
    progress(label.replace(/^Downloading /, 'Installing '));
    if (process.platform === 'linux' && archive.endsWith('.zip')) {
      await run('unzip', ['-qo', archive, '-d', staging]);
    } else {
      await run('tar', ['-xf', archive, '-C', staging, '--strip-components', String(strip)]);
    }
    await rm(destination, { recursive: true, force: true });
    await rename(join(staging, inner), destination);
  } finally {
    await rm(archive, { force: true });
    await rm(staging, { recursive: true, force: true });
  }
}

export const node = join('node', windows ? 'node.exe' : 'bin/node');
const npm = join('node', windows ? '' : 'lib', 'node_modules/npm/bin/npm-cli.js');
const server = 'node_modules/expo-device-hub';
const scrcpy = server + '/vendor/serve-emu/vendor/scrcpy-server-v4.0';
const lock = new URL('package-lock.json', import.meta.url);
const revision = createHash('sha256').update(version).update(await readFile(lock)).digest('hex');

export async function engineReady(platform = 'android') {
  const native = server + '/vendor/serve-sim/dist/native/serve-sim-native.node';
  return (await readFile('engine.version', 'utf8').catch(() => '')) === revision &&
    await present(node) && await present(server + '/dist/server/index.mjs') &&
    await present('node_modules/ws/index.js') && await present(platform === 'ios' ? native : scrcpy);
}

export async function installEngine(target = 'android') {
  await rm('engine.version', { force: true });
  const [platform, hash] = Object.values(releases).find(([platform]) =>
    platform === (windows ? 'win' : process.platform) + '-' + process.arch);
  const name = 'node-' + version + '-' + platform + (windows ? '.zip' : '.tar.gz');
  if (!await present(node) || !await present(npm) || (await run(node, ['-v']).catch(() => '')).trim() !== version) {
    await unpack('https://nodejs.org/dist/' + version + '/' + name, hash, 'node', 'Downloading device tools');
  }

  progress('Installing device tools');
  await copyFile(lock, 'package-lock.json');
  await copyFile(new URL('package.json', import.meta.url), 'package.json');
  await run(node, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--cache=.npm'], { timeout: 600_000 });
  await rm('.npm', { recursive: true, force: true });
  if (target === 'android') {
    await mkdir(dirname(scrcpy), { recursive: true });
    await download('https://github.com/Genymobile/scrcpy/releases/download/v4.0/scrcpy-server-v4.0',
      '84924bd564a1eb6089c872c7521f968058977f91f5ff02514a8c74aff3210f3a', scrcpy, 'Downloading screen streaming tools');
  }
  await writeFile('engine.version', revision);
}
