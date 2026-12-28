import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { limits } from './idle.mjs';
import { currentDevice, runtimeFor, simctl, stopDevice, untilSimulatorUnused } from './ios-simulator.mjs';
import { fail, progress, report } from './runtime.mjs';
import { streamServer } from './stream.mjs';

const [origin, device, model] = process.argv.slice(2);
const token = randomBytes(32).toString('base64url');
const require = createRequire(resolve('package.json'));
const closing = new AbortController();
let stream, middleware, expected = 0, owned = false;
const close = () => closing.abort();
process.stdin.on('data', () => { expected = Date.now(); }).once('end', close);
process.stdout.on('error', close);
process.once('SIGTERM', close);
process.once('SIGINT', close);

async function boot() {
  const saved = await currentDevice(model);
  if (!saved || saved.udid !== device || !saved.isAvailable) throw new Error('Cannot verify Build’s iPhone simulator.');
  const runtime = await runtimeFor(saved);
  if (!runtime) throw new Error('The iOS runtime is unavailable.');
  if (closing.signal.aborted) return;
  progress('Starting ' + saved.name);
  owned = true;
  if (saved.state === 'Shutdown') await simctl('boot', device);
  // The screen and input services are not ready when simctl boot first returns.
  await simctl('bootstatus', device);
  if (closing.signal.aborted) return;
  for (const key of Object.keys(process.env)) {
    if (/^(EXPO_DEVICE_HUB_|SERVE_SIM_)/i.test(key)) delete process.env[key];
  }
  process.env.SERVE_SIM_STATE_DIR = resolve('session');
  const { simMiddleware, startDeviceInProcess } = await import(pathToFileURL(resolve('node_modules/expo-device-hub/vendor/serve-sim/dist/middleware.js')));
  const basePath = '/vendor/serve-sim';
  const streamSettings = { transport: 'http', codec: 'h264' };
  middleware = simMiddleware({
    device, singleDevice: device, basePath, streamSettings, proxyHelpers: true, clipboard: 'unmanaged',
    requirePreviewToken: true, execToken: token, disableShare: true, loopbackOnly: true,
  });
  const hub = {
    default: middleware,
    webSocketHandlers: {
      [basePath + '/helper/ws'](ws, request) {
        if (!middleware.handleWebSocket(request, ws)) ws.close();
      },
    },
  };
  stream = await streamServer({ hub, WebSocketServer: require('ws').WebSocketServer, origin, token, device, ios: true });
  await startDeviceInProcess(device, Number(new URL(stream.baseUrl).port), basePath, streamSettings, undefined,
    undefined, { signal: closing.signal, requireReady: true });
  report({ state: 'running', device, baseUrl: stream.baseUrl, token, version: runtime.version });
  const viewed = () => stream.viewers() > 0 || Date.now() - expected < limits.check;
  if (await untilSimulatorUnused({ device, viewed, signal: closing.signal })) report({ state: 'asleep' });
}

try {
  await boot();
} catch (error) {
  if (!closing.signal.aborted) {
    fail(error);
    process.exitCode = 1;
  }
} finally {
  stream?.close();
  try { await middleware?.dispose(); } catch { process.exitCode = 1; }
  try { if (owned) await stopDevice(model, device); } catch (error) { console.error(error); process.exitCode = 1; }
  process.exit(process.exitCode || 0);
}
