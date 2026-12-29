// Used by Connect and managed provider updates. Installs an official native package without npm or its scripts.
// Build reads one JSON message per line, and stops this by closing its input.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const { url, integrity, vendor, archive, executable } = JSON.parse(process.argv[2]);
const { get } = await import(url.startsWith('http:') ? 'node:http' : 'node:https');
const say = message => process.stdout.write(JSON.stringify(message) + '\n');
const stop = new AbortController(), { signal } = stop;
process.stdin.on('close', () => stop.abort()).on('error', () => stop.abort()).resume();

const SILENCE = 20_000, TRIES = 5, LARGEST = 300 * 1024 * 1024;
let received = await stat(archive).then(file => file.size, () => 0), total = 0, heard = Date.now();
let samples = [];
function report() {
  const now = Date.now(), waiting = now - heard > 8000;
  // The speed of the last five seconds.
  samples = [...samples.filter(([at, size]) => now - at <= 5000 && size <= received), [now, received]];
  const [[since, before]] = samples;
  say({ step: 'downloading', received, total, waiting, speed: waiting || now === since ? 0 : Math.round((received - before) * 1000 / (now - since)) });
}

// There is no limit on the whole download: a slow connection may take as long as it needs.
async function request() {
  const response = await new Promise((resolve, reject) => {
    const request = get(url, { signal, timeout: SILENCE, headers: received ? { range: `bytes=${received}-` } : {} }, resolve);
    request.on('timeout', () => request.destroy(Error('The server stopped sending.'))).on('error', reject);
  });
  const status = response.statusCode, range = /(\d+|\*)(?:-\d+)?\/(\d+)$/.exec(response.headers['content-range'] ?? '');
  if (status === 416 && Number(range?.[2]) === received) return void response.destroy();
  if (status !== 200 && !(status === 206 && Number(range?.[1]) === received)) {
    response.destroy();
    // The unfinished file does not fit this answer. Start again.
    if (status === 206 || status === 416) await rm(archive, { force: true });
    throw Object.assign(Error('Unexpected answer ' + status), { code: 'SERVER' });
  }
  if (status === 200) received = 0;
  total = status === 206 ? Number(range[2]) : Number(response.headers['content-length']) || 0;
  heard = Date.now();
  await pipeline(response, async function* (source) {
    for await (const chunk of source) {
      heard = Date.now();
      yield chunk;
      received += chunk.length;
      if (received > LARGEST) throw Object.assign(Error('Unexpected size'), { code: 'DAMAGED' });
    }
  }, createWriteStream(archive, { flags: status === 206 ? 'a' : 'w' }), { signal });
  if (total && received < total) throw Error('The connection closed early.');
}

async function download() {
  const timer = setInterval(report, 250);
  try {
    for (let best = received, failures = 0; ;) {
      try { return await request(); }
      catch (error) {
        // The file has its own errors, such as a full disk. Everything else is the network.
        if (signal.aborted || error.syscall === 'write' || error.syscall === 'open' || error.code === 'DAMAGED') throw error;
        received = await stat(archive).then(file => file.size, () => 0);
        failures = received > best ? 0 : failures + 1;
        best = Math.max(best, received);
        if (failures === TRIES) throw error.code === 'SERVER' ? error : Object.assign(error, { code: 'NETWORK' });
        await sleep(500 * 2 ** failures, undefined, { signal });
      }
    }
  } finally { clearInterval(timer); }
}

// Checks a file against the registry's checksum and the one its vendor publishes.
async function verify(file, sha512, sha256) {
  const hashes = { sha512: createHash('sha512'), sha256: createHash('sha256') };
  await pipeline(createReadStream(file), async source => {
    for await (const chunk of source) for (const hash of Object.values(hashes)) hash.update(chunk);
  }, { signal });
  if (sha512 && 'sha512-' + hashes.sha512.digest('base64') !== sha512 || sha256 && hashes.sha256.digest('hex') !== sha256)
    throw Object.assign(Error('Checksum'), { code: 'DAMAGED' });
}

const reasons = { NETWORK: 'network', SERVER: 'server', DAMAGED: 'damaged', ENOSPC: 'space', EDQUOT: 'space', EACCES: 'denied', EPERM: 'denied', EBUSY: 'denied' };
try {
  report();
  await download();
  report();
  say({ step: 'installing' });
  if (!integrity || !vendor.archive && !vendor.program) throw Error('No checksum');
  await verify(archive, integrity, vendor.archive);
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe')
    : existsSync('/usr/bin/tar') ? '/usr/bin/tar' : '/bin/tar';
  // Build owns this temporary folder and publishes it. Nothing in it may run: Windows
  // cannot move the folder of a running program.
  await promisify(execFile)(tar, ['-xzf', archive, '-C', process.cwd()], { signal, windowsHide: true })
    .catch(error => { throw /no space left/i.test(error.stderr) ? Object.assign(error, { code: 'ENOSPC' }) : error; });
  const program = join('package', executable);
  if (vendor.program) await verify(program, undefined, vendor.program);
  await chmod(program, 0o755);
  say({ step: 'done' });
} catch (error) {
  if (error.code === 'DAMAGED') await rm(archive, { force: true });
  if (!signal.aborted) say({ error: reasons[error.code] ?? 'unknown' });
  process.exitCode = 1;
}
process.stdin.destroy();
