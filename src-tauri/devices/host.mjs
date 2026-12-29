import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { androidEnv, runtime } from './android.mjs';
import { emulatorExited, endEmulator, startWithGraphics, verifyScreen } from './graphics.mjs';
import { limits, untilUnused } from './idle.mjs';
import { fail, present, progress, report, run } from './runtime.mjs';
import { avdName, savedModels } from './virtual.mjs';
import { streamServer } from './stream.mjs';

const [origin, javaHome, id] = process.argv.slice(2);
const token = randomBytes(32).toString('base64url');
const name = avdName(id);
const model = (await savedModels()).find(item => item.id === id)?.name;
const require = createRequire(resolve('package.json'));
let hub, device, stream, adbStarted, expected = 0;
const lifetime = new Promise(resolve => {
  // Build writes a line when someone opens the device, and closes the pipe to stop it.
  process.stdin.on('data', () => { expected = Date.now(); }).once('end', resolve);
  process.stdout.on('error', resolve);
  process.once('SIGTERM', resolve);
  process.once('SIGINT', resolve);
});
const closing = new AbortController();
void lifetime.then(() => closing.abort());

async function devices(path, body) {
  const response = await hub.default(new Request('http://127.0.0.1/api/devices/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { host: '127.0.0.1', origin: 'http://127.0.0.1', authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  }));
  return response.json();
}

async function action(action, args) {
  const result = await devices(action, { platform: 'android', name, ...args });
  if (!result.ok) {
    if (/^emulator-\d+$/.test(result.serial)) device = result.serial;
    const detail = result.errors?.[0]?.message || result.error || 'Android ' + action + ' failed.';
    throw new Error(detail.split('For details, try')[0].trim().slice(0, 400));
  }
  return result;
}

const owner = () => run('adb', ['-s', device, 'emu', 'avd', 'name'], { timeout: 5000 })
  .then(output => output.split(/\r?\n/)[0].trim()).catch(() => '');

// What Android really draws with. The emulator can pick a CPU renderer even when asked for the GPU.
async function renderer() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { renderer } = await devices('gpu?serial=' + device).catch(() => ({}));
    if (renderer) return { name: renderer.name, software: renderer.software };
    await sleep(300);
  }
  return null;
}

async function boot() {
  if (!model) throw new Error('Unknown Android model.');
  const port = createServer();
  port.listen(0, '127.0.0.1');
  await once(port, 'listening');
  const adbPort = port.address().port;
  port.close();
  for (const key of Object.keys(process.env)) {
    if (/^(EXPO_DEVICE_HUB_|SERVE_EMU_|ADB_SERVER_SOCKET|ANDROID_SERIAL)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, androidEnv(javaHome), {
    ANDROID_ADB_SERVER_PORT: String(adbPort),
    EXPO_DEVICE_HUB_BASE_PATH: '',
    EXPO_DEVICE_HUB_PLATFORM: 'android',
    EXPO_DEVICE_HUB_SESSION_TOKEN: token,
    EXPO_DEVICE_HUB_SERVE_EMU_OPTIONS: JSON.stringify({ streamMode: 'scrcpy', maxSize: 1440, maxFps: 60 }),
  });
  const avds = process.env.ANDROID_AVD_HOME;
  await mkdir(avds, { recursive: true });
  await run('adb', ['start-server'], { timeout: 15000 });
  adbStarted = true;
  hub = await import(pathToFileURL(resolve('node_modules/expo-device-hub/dist/server/index.mjs')));
  const avd = join(avds, name + '.avd');
  const created = () => present(join(avds, name + '.ini'));
  // The last session can still be saving its snapshot.
  if (!await emulatorExited(avd)) throw new Error(model + ' is already running. Quit other copies of Build and try again.');
  progress(await created() ? 'Starting ' + model : 'Creating ' + model);
  await startWithGraphics({
    async start(graphics) {
      // Hub adds these last, so they win over the graphics settings saved in the AVD.
      process.env.EXPO_DEVICE_HUB_EMULATOR_EXTRA_ARGS = graphics;
      const deadline = Date.now() + 180_000;
      const booting = await created() ? action('boot', { id: name }) : action('create', { runtime, deviceType: id });
      const result = await booting.catch(async error => {
        // Hub gives up if any other Android device disconnects. Keep waiting while this one is still starting.
        if (!device || await owner() !== name) throw error;
        await run('adb', ['-s', device, 'wait-for-device'], { timeout: Math.max(1, deadline - Date.now()) }).catch(() => { throw error; });
        return { serial: device };
      });
      if (!/^emulator-\d+$/.test(result.serial)) throw new Error('Android did not return an emulator serial.');
      device = result.serial;
    },
    verify: () => verifyScreen(device, closing.signal),
    async abandon(error) {
      if (closing.signal.aborted || !await created()) throw error;
      const responds = device && await owner() === name;
      if (responds) await action('shutdown', { id: device }).catch(() => {});
      await endEmulator(avd, responds ? 20_000 : 5000);
      device = undefined;
    },
  });
  stream = await streamServer({ hub, WebSocketServer: require('ws').WebSocketServer, origin, token, device, model });
  report({ state: 'running', device, adbPort, baseUrl: stream.baseUrl, token, graphics: await renderer() });
  const viewed = () => stream.viewers() > 0 || Date.now() - expected < limits.check;
  const unused = await Promise.race([lifetime.then(() => false), untilUnused({ device, viewed, signal: closing.signal })]);
  // Stopping saves the open apps, so the next start continues from here.
  if (unused) report({ state: 'asleep' });
}

async function stop() {
  stream?.close();
  await hub?.shutdownAndroid().catch(() => { process.exitCode = 1; });
  if (device) {
    // The emulator is detached. A recycled adb serial must never stop someone else's AVD.
    if (await owner() !== name) throw new Error('Cannot verify emulator ownership.');
    await action('shutdown', { id: device });
  }
}

try {
  await boot();
} catch (error) {
  fail(error);
  process.exitCode = 1;
} finally {
  try { await stop(); }
  catch { process.exitCode = 1; }
  if (adbStarted) await run('adb', ['kill-server'], { timeout: 5000 }).catch(() => {});
  process.exit(process.exitCode || 0);
}
