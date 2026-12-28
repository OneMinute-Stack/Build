import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { progress, run, windows } from './runtime.mjs';

const record = 'graphics.json';
const retryAfter = 7 * 24 * 3600_000;

// A new emulator or OS version can fix or break a graphics driver, so it needs a new check.
async function currentSetup() {
  const properties = await readFile('sdk/emulator/source.properties', 'utf8').catch(() => '');
  return [properties.match(/^Pkg\.Revision=(\S+)/m)?.[1], process.platform, release()].join(' ');
}

async function savedMode(setup) {
  const saved = await readFile(record, 'utf8').then(JSON.parse).catch(() => null);
  if (saved?.setup !== setup) return;
  if (saved.mode === 'host' || (saved.mode === 'software' && Date.now() - saved.at < retryAfter)) return saved.mode;
}

// avdmanager saves hw.gpu.enabled=no, which keeps a headless emulator on the CPU.
// Start on the GPU instead, and use the CPU only where the GPU does not work.
export async function startWithGraphics({ start, verify, abandon }) {
  const setup = await currentSetup();
  const saved = await savedMode(setup);
  const save = mode => writeFile(record, JSON.stringify({ setup, mode, at: Date.now() })).catch(() => {});
  if (saved !== 'software') {
    try {
      if (saved) return await start('-gpu host');
      // A snapshot can restore a dark screen, so check a GPU from a full boot.
      await start('-gpu host -no-snapshot-load');
      progress('Checking graphics');
      await verify();
      return await save('host');
    } catch (error) {
      await abandon(error);
    }
    progress('Starting with software graphics');
  }
  await start('-gpu software');
  // The GPU is only at fault if Android starts without it. If it worked before, check it again next time.
  if (saved === 'host') await rm(record, { force: true });
  else if (!saved) await save('software');
}

// A broken driver can boot Android and still show nothing. Wait for a screen that is not only black or white.
export async function verifyScreen(device, signal, { timeout = 120_000, silence = 15_000 } = {}) {
  const probe = "getprop sys.boot_completed; screencap | tail -c +17 | tr -d '\\000\\377' | head -c 1 | wc -c";
  const started = Date.now();
  let answered = started;
  while (Date.now() - started < timeout) {
    signal.throwIfAborted();
    const state = await run('adb', ['-s', device, 'shell', probe], { timeout: 10_000 }).catch(() => '');
    if (/^1\s+1\s*$/.test(state)) return;
    if (state) answered = Date.now();
    else if (Date.now() - answered > silence) throw new Error('Android stopped while it was starting.');
    await sleep(500);
  }
  throw new Error('Android did not show its screen.');
}

// The emulator writes its process ID into the AVD while it runs. A crash leaves the file behind.
async function emulatorProcess(avd) {
  const lock = join(avd, 'hardware-qemu.ini.lock');
  const folder = (await stat(lock).catch(() => null))?.isDirectory();
  const pid = parseInt(await readFile(folder ? join(lock, 'pid') : lock, 'utf8').catch(() => ''), 10);
  if (!(pid > 1)) return;
  const command = await (process.platform === 'linux' ? readFile('/proc/' + pid + '/cmdline', 'utf8') :
    windows ? run('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { timeout: 10_000 }) :
      run('/bin/ps', ['-p', String(pid), '-o', 'args='], { timeout: 10_000 })).catch(() => '');
  if (command.includes('qemu-system')) return pid;
}

export async function emulatorExited(avd, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (await emulatorProcess(avd)) {
    if (Date.now() > deadline) return false;
    await sleep(250);
  }
  return true;
}

// Two emulators must never share one AVD. Give a failed one time to exit before ending it.
export async function endEmulator(avd, timeout) {
  if (await emulatorExited(avd, timeout)) return;
  const pid = await emulatorProcess(avd);
  try { if (pid) process.kill(pid, 'SIGKILL'); } catch { /* It exited in the meantime. */ }
  if (!await emulatorExited(avd, timeout)) throw new Error('The emulator did not stop. Restart your computer and try again.');
}
