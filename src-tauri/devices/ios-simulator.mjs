import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { savedModels, updateModel } from './virtual.mjs';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { limits } from './idle.mjs';
import { progress, run } from './runtime.mjs';

const execute = promisify(execFile);
const id = /^[A-F0-9]{8}-(?:[A-F0-9]{4}-){3}[A-F0-9]{12}$/;

export const simctl = (...args) => run('/usr/bin/xcrun', ['simctl', ...args]);
async function list(kind) {
  // Full device sets can exceed the command logger's 32 KB tail.
  const { stdout } = await execute('/usr/bin/xcrun', ['simctl', 'list', kind, '--json'], {
    timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout)[kind];
}

export function selectRuntime(runtimes, saved, type = saved?.id) {
  return runtimes.filter(runtime => runtime.isAvailable &&
    runtime.identifier.startsWith('com.apple.CoreSimulator.SimRuntime.iOS-') &&
    (!saved || runtime.identifier === saved.runtime) &&
    (!type || !runtime.supportedDeviceTypes || runtime.supportedDeviceTypes.some(d => d.identifier === type)))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
}

export async function runtimeFor(device, type) {
  return selectRuntime(await list('runtimes'), device, type);
}

export function simulatorModels(types, runtimes) {
  const models = [];
  for (const type of types) {
    if (!['iPhone', 'iPad'].includes(type.productFamily)) continue;
    const possible = runtimes.filter(r => {
      const [major, minor = 0, patch = 0] = r.version.split('.').map(Number);
      const version = major * 65536 + minor * 256 + patch;
      return version >= (type.minRuntimeVersion ?? 0) && version <= (type.maxRuntimeVersion ?? Infinity);
    });
    const runtime = selectRuntime(possible, undefined, type.identifier);
    if (runtime) models.push({ id: type.identifier, name: type.name, runtime: runtime.identifier, version: runtime.version });
  }
  return models;
}

export async function availableModels() {
  return simulatorModels(await list('devicetypes'), await list('runtimes'));
}

// Never target "booted", a display name alone, or a simulator picked by CoreSimulator.
export function ownedDevice(devices, saved) {
  if (!id.test(saved.udid) || !saved.deviceName?.startsWith('Build ' + saved.name + ' · ') || !/ · [0-9a-f]{12}$/.test(saved.deviceName)) {
    throw new Error('Build could not verify the saved simulator identity.');
  }
  const device = devices[saved.runtime]?.find(d => d.udid === saved.udid);
  if (device && (device.name !== saved.deviceName || device.deviceTypeIdentifier !== saved.id)) {
    throw new Error('The saved simulator changed outside Build. Restore its original name in Xcode and try again.');
  }
  return device && { ...saved, state: device.state, isAvailable: device.isAvailable };
}

export async function currentDevice(model) {
  const saved = (await savedModels()).find(entry => entry.id === model);
  if (saved) return ownedDevice(await list('devices'), saved);
}

export async function createDevice(model) {
  progress('Creating ' + model.name);
  const deviceName = 'Build ' + model.name + ' · ' + randomUUID().slice(-12);
  const udid = (await simctl('create', deviceName, model.id, model.runtime)).trim();
  if (!id.test(udid)) throw new Error('Xcode did not return a simulator identifier.');
  try {
    await updateModel(model.id, { ...model, deviceName, udid });
  } catch (error) {
    await simctl('delete', udid).catch(() => {});
    throw error;
  }
  return udid;
}

export async function stopDevice(model, udid) {
  const device = await currentDevice(model);
  if (!device) return;
  if (device.udid !== udid) throw new Error('Simulator identity changed during shutdown.');
  if (device.state === 'Shutdown') return;
  if (device.state !== 'Shutting Down') await simctl('shutdown', udid);
  for (let remaining = 30; remaining > 0; remaining--) {
    const state = await currentDevice(model);
    if (!state || state.state === 'Shutdown') return;
    await sleep(500);
  }
  throw new Error('The simulator is still shutting down. Try again shortly.');
}

export function runtimeBytes(line) {
  const match = line.match(/\(([\d.]+) ([KMGT]?)B of ([\d.]+) ([KMGT]?)B\)/);
  if (!match) return;
  const bytes = (value, prefix) => Math.round(Number(value) * 1000 ** ' KMGT'.indexOf(prefix || ' '));
  return [bytes(match[1], match[2]), bytes(match[3], match[4])];
}

// Keep an active Xcode build/test targeting this UDID alive while the Devices pane is away.
async function inUse(device) {
  try {
    await execute('/usr/bin/pgrep', ['-if', '(^|/)(xcodebuild|simctl)[[:space:]].*' + device], { timeout: 5000 });
    return true;
  } catch (error) {
    if (error.code === 1) return false;
    throw error;
  }
}

export async function untilSimulatorUnused({ device, viewed, signal, active = inUse, time = limits }) {
  let until = Date.now() + time.viewed;
  while (await sleep(time.check, true, { signal }).catch(() => false)) {
    if (viewed()) {
      until = Math.max(until, Date.now() + time.viewed);
      continue;
    }
    try {
      if (await active(device)) until = Date.now() + time.adb;
    } catch {
      continue;
    }
    if (Date.now() >= until && !viewed()) return !signal.aborted;
  }
  return false;
}
