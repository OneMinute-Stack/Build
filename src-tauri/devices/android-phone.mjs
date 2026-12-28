import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cancelSetup, engineReady, exe, fail, installEngine, node, plain, present, progress, report, run, unpack } from './runtime.mjs';
import { streamServer } from './stream.mjs';

// Google's phone tools, on the same terms as the Android SDK licence shown before the download.
const version = '37.0.4';
const archives = {
  darwin: ['darwin', 'afc79bd65189cd57bbd55ee86cecbf5ceac7df986eb44c089fe20b2797112045'],
  linux: ['linux', 'dc3b78d8707b2163a510bc6a4715315e7735df71282d5112544fceeb96ad9ec8'],
  win32: ['win', '03970b47fa3fa4115287c1ed1a47226bbee4d7af467abf42b31ddcdbac02722a'],
};
// Google makes its Linux tools for x64 only. Windows on ARM runs the Windows ones by itself.
const supported = process.platform !== 'linux' || process.arch === 'x64';
const unusedAfter = 2 * 60_000; // Mirroring keeps the phone busy, so it ends soon after nobody is looking.
const tools = resolve('platform-tools');
const adb = join(tools, 'adb' + exe);
const [action, origin, id] = process.argv.slice(2);

const toolsReady = async () => await present(adb) && await engineReady() &&
  (await readFile(join(tools, 'source.properties'), 'utf8').catch(() => '')).includes('Pkg.Revision=' + version);

async function install() {
  if (!supported) throw new Error('Connecting an Android phone isn’t possible on Linux computers with an ARM processor yet.');
  const [name, hash] = archives[process.platform];
  await unpack(`https://dl.google.com/android/repository/platform-tools_r${version}-${name}.zip`, hash, tools, 'Downloading Android tools');
  if (!await engineReady()) await installEngine();
}

const closing = new AbortController();
const { signal } = closing;
const close = () => { closing.abort(); cancelSetup(); };
const pause = ms => sleep(ms, undefined, { signal }).catch(() => {});

const rotation = async () => JSON.parse(await readFile('rotation.json', 'utf8').catch(() => '{}'));
const phones = async () => JSON.parse(await readFile('phones.json', 'utf8').catch(() => '[]'));
async function save(phone) {
  await writeFile('phones.json', JSON.stringify([...(await phones()).filter(other => other.id !== phone.id), phone]));
  return phone;
}
async function forget() {
  const { [id]: _, ...rotations } = await rotation();
  await writeFile('rotation.json', JSON.stringify(rotations));
  await writeFile('phones.json', JSON.stringify((await phones()).filter(phone => phone.id !== id)));
}

// A plugged-in phone can only belong to one server. Sharing the computer's usual one keeps it
// available to the developer's own tools and to agents, so Build never stops that server.
async function startServer() {
  const server = spawn(adb, ['start-server'], { stdio: 'ignore', windowsHide: true, signal });
  const [code] = await once(server, 'exit');
  if (code !== 0) throw new Error('Build could not start the Android tools. Try again.');
}

// Emulators and network emulators are not phones. Android gives a paired phone this service name.
async function attached() {
  const output = await run(adb, ['devices'], { timeout: 10_000 });
  return [...output.matchAll(/^(\S+)\t(.+?)\r?$/gm)]
    .map(([, serial, state]) => ({ serial, state, wireless: serial.includes('._adb-tls-connect.') }))
    .filter(({ serial, wireless }) => wireless || !/^emulator-|:\d+$/.test(serial));
}

async function describe(serial) {
  const output = await run(adb, ['-s', serial, 'shell',
    'getprop ro.serialno; getprop ro.product.manufacturer; getprop ro.product.model; settings get global device_name'], { timeout: 10_000 });
  const [number, maker, model, name] = output.split(/\r?\n/).map(line => line.trim());
  const full = model?.toLowerCase().startsWith(maker?.toLowerCase()) ? model : `${maker} ${model}`;
  return { id: number || serial, name: name && name !== 'null' ? name : full.trim() || 'Android phone' };
}

// The tool draws its QR code with half blocks, where a filled half is a light module.
export function qrCode(text) {
  const lines = text.replace(/\x1b\[[\d;]*m/g, '').split(/\r?\n/).filter(line => /^[█▀▄ ]{21,}$/.test(line));
  const rows = lines.flatMap(line => ['█▀', '█▄'].map(light => [...line].map(half => light.includes(half) ? 0 : 1)));
  const dark = rows.map(row => row.includes(1));
  const top = dark.indexOf(true), left = rows[top]?.indexOf(1);
  const size = rows[top]?.lastIndexOf(1) - left + 1;
  // Every QR code is 21 modules wide, plus four for each version.
  if (!(size >= 21) || size % 4 !== 1 || rows.length < top + size) return;
  return rows.slice(top, top + size).map(row => row.slice(left, left + size).join(''));
}

async function pair() {
  let qr, cable = false, allowing = false;
  const show = () => progress('Waiting for your phone', undefined, { pairing: { qr, cable, allow: allowing } });
  const scanner = spawn(adb, ['pair', '--qr'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const stop = () => scanner.kill();
  signal.addEventListener('abort', stop, { once: true });
  let text = '';
  scanner.stdout.setEncoding('utf8').on('data', data => {
    text += data;
    if (qr || !text.includes('Waiting for device')) return;
    qr = qrCode(text);
    show();
  });
  scanner.stderr.setEncoding('utf8').on('data', data => { text += data; });
  const scanned = new Promise(done => scanner.on('error', done).on('close', done)).then(() => {
    const name = /Successfully paired to .*\[guid=([^\]\s]+)\]/.exec(text)?.[1];
    if (name) return name;
    if (signal.aborted) return new Promise(() => {});
    if (!qr) {
      // Some networks and computers block the search for phones, but a cable still works.
      cable = true;
      show();
      return new Promise(() => {});
    }
    throw new Error('That code didn’t work. Try again to get a new one.');
  });
  scanned.catch(() => {});

  const saved = new Set((await phones()).map(phone => phone.id));
  const already = new Set((await attached()).filter(({ state }) => state === 'device').map(({ serial }) => serial));
  async function plugged() {
    while (!signal.aborted) {
      // Paired phones can come back over Wi-Fi by themselves, also after they were removed here.
      const found = (await attached()).filter(({ wireless }) => !wireless);
      for (const phone of found.filter(({ state }) => state === 'device')) {
        const details = await describe(phone.serial).catch(() => null);
        // Phones that Build knows and that were here all along are not the one being added.
        if (details && !(saved.has(details.id) && already.has(phone.serial))) return details;
      }
      if (found.some(({ state }) => state.startsWith('no permissions'))) {
        throw new Error('This computer doesn’t allow USB access to your phone yet. Connect it over Wi-Fi instead.');
      }
      const waiting = found.some(({ state }) => state === 'unauthorized');
      if (waiting !== allowing) {
        allowing = waiting;
        show();
      }
      await pause(1500);
    }
  }
  async function wireless() {
    const name = await scanned;
    progress('Pairing');
    for (const until = Date.now() + 20_000; Date.now() < until && !signal.aborted; await pause(500)) {
      const phone = (await attached()).find(({ serial, state }) => serial.startsWith(name) && state === 'device');
      if (phone) return describe(phone.serial);
    }
    throw new Error('Your phone is paired, but Build can’t reach it. Turn Wireless debugging off and on, then try again.');
  }
  try {
    return save(await Promise.race([wireless(), plugged()]));
  } finally {
    stop();
  }
}

// A cable is faster than Wi-Fi, so it wins when both are there.
async function find(phone) {
  const known = new Map();
  let asked = false;
  for (let until = Date.now() + 12_000; Date.now() < until && !signal.aborted; await pause(700)) {
    const found = (await attached()).sort((a, b) => a.wireless - b.wireless);
    for (const { serial, state, wireless } of found) {
      const named = serial === phone.id || serial.startsWith(`adb-${phone.id}-`);
      if (state === 'unauthorized' && named && !asked) {
        asked = true;
        until += 60_000;
        progress('Tap Allow on ' + phone.name);
      }
      if (state !== 'device') continue;
      if (!named && !known.has(serial)) known.set(serial, (await describe(serial).catch(() => null))?.id);
      if (named || known.get(serial) === phone.id) return { serial, wireless };
    }
    const services = await run(adb, ['mdns', 'services'], { timeout: 5000 }).catch(() => '');
    // Dialled by name instead of address, so it is recognised as this phone and not as a network emulator.
    const service = services.split(/\r?\n/).find(line => line.startsWith(`adb-${phone.id}-`) && line.includes('_adb-tls-connect'))?.split(/\s/)[0];
    if (service) await run(adb, ['connect', service + '._adb-tls-connect._tcp'], { timeout: 5000 }).catch(() => {});
  }
  throw new Error(`Build can’t reach ${phone.name}. Unlock it, check that Wireless debugging is on and that it’s on the same Wi-Fi as this computer, or plug it in.`);
}

// Turning the screen from Build switches off the phone's own auto-rotate. It is the user's phone, so
// put both settings back afterwards, or at the next connection if the phone went away first.
async function keepRotation(phone, serial) {
  const shell = command => run(adb, ['-s', serial, 'shell', command], { timeout: 5000, signal: undefined });
  async function restore() {
    const { [phone.id]: before, ...others } = await rotation();
    if (!before) return;
    await shell(before.map(([name, value]) => `settings put system ${name} ${value}`).join('; '));
    await writeFile('rotation.json', JSON.stringify(others));
  }
  await restore();
  // In this order: Android switches auto-rotate off again if the direction changes just before it.
  const names = ['accelerometer_rotation', 'user_rotation'];
  const values = (await shell(names.map(name => 'settings get system ' + name).join('; '))).trim().split(/\s+/);
  const before = names.map((name, index) => [name, values[index]]).filter(([, value]) => /^\d$/.test(value));
  await writeFile('rotation.json', JSON.stringify({ ...await rotation(), [phone.id]: before }));
  return restore;
}

async function mirror(phone) {
  progress('Looking for ' + phone.name);
  const { serial, wireless } = await find(phone);
  signal.throwIfAborted();
  progress('Opening ' + phone.name);
  await run(adb, ['-s', serial, 'shell', 'input keyevent KEYCODE_WAKEUP'], { timeout: 10_000 }).catch(() => {});
  const restoreRotation = await keepRotation(phone, serial).catch(() => async () => {});
  const token = randomBytes(32).toString('base64url');
  for (const key of Object.keys(process.env)) {
    if (/^(EXPO_DEVICE_HUB_|SERVE_EMU_|ANDROID_SERIAL)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    ANDROID_HOME: resolve('.'), ANDROID_SDK_ROOT: resolve('.'), PATH: [tools, process.env.PATH].join(delimiter),
    EXPO_DEVICE_HUB_BASE_PATH: '',
    EXPO_DEVICE_HUB_PLATFORM: 'android',
    EXPO_DEVICE_HUB_SESSION_TOKEN: token,
    EXPO_DEVICE_HUB_SERVE_EMU_OPTIONS: JSON.stringify({ streamMode: 'scrcpy', maxSize: 1440, maxFps: 60 }),
  });
  const hub = await import(pathToFileURL(resolve('node_modules/expo-device-hub/dist/server/index.mjs')));
  const { WebSocketServer } = createRequire(resolve('package.json'))('ws');
  const stream = await streamServer({ hub, WebSocketServer, origin, token, device: serial, model: phone.name });
  report({ state: 'running', id: phone.id, name: phone.name, wireless, device: serial, baseUrl: stream.baseUrl, token, phones: await phones() });
  let lost = false;
  void run(adb, ['-s', serial, 'wait-for-disconnect'], { timeout: 0 }).catch(() => {}).then(() => { lost = !signal.aborted; });
  for (let seen = Date.now(); !signal.aborted && !lost && Date.now() - seen < unusedAfter; await pause(500)) {
    if (stream.viewers()) seen = Date.now();
  }
  if (!signal.aborted) {
    report(lost ? { state: 'lost', error: `${wireless ? 'Check that it’s on the same Wi-Fi as this computer' : 'Check the cable'}, then try again.` } :
      { state: 'asleep' });
  }
  stream.close();
  await hub.shutdownAndroid().catch(() => {});
  if (!lost) await restoreRotation().catch(() => {});
}

async function main() {
  // Build closes the pipe to stop this script, also when the app quits or crashes.
  process.stdin.once('end', close).resume();
  process.stdout.on('error', close);
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  try {
    if (action === 'install') await install();
    if (action === 'forget') await forget();
    if (action === 'check' || action === 'forget') {
      report(await toolsReady() ? { state: 'ready', phones: await phones() } : { state: 'setup' });
    } else if (!await toolsReady()) {
      report({ state: 'setup' });
    } else if (action === 'install') {
      report({ state: 'ready', phones: await phones() });
    } else {
      await startServer();
      if (action === 'pair') {
        report({ state: 'paired', phone: await pair() });
      } else {
        const phone = (await phones()).find(phone => phone.id === id);
        if (!phone) throw new Error('This phone is no longer paired. Connect it again.');
        await mirror(phone);
      }
    }
  } catch (error) {
    if (!signal.aborted) fail(error);
    process.exitCode = 1;
  } finally {
    close();
    process.stdin.destroy();
    setTimeout(() => process.exit(), 3000).unref();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (action === 'connect' && await toolsReady()) {
    // The screen needs native parts that Build's own hardened runtime cannot load.
    const child = spawn(resolve(node), [process.argv[1], 'mirror', origin, id], { stdio: 'inherit', windowsHide: true });
    const [code] = await once(child, 'exit');
    process.exit(code ?? 1);
  }
  await main();
}
