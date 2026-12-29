import { statfs } from 'node:fs/promises';
import { downloadMeter } from './download-progress.mjs';
import { inventory, updateModel } from './virtual.mjs';
import { availableModels, createDevice, currentDevice, runtimeBytes, runtimeFor, simctl, stopDevice } from './ios-simulator.mjs';
import { cancelSetup, engineReady, fail, installEngine, progress, report, run } from './runtime.mjs';

process.stdin.once('end', cancelSetup).resume().unref?.();
process.stdout.on('error', cancelSetup);

async function downloadRuntime() {
  const { bavail, bsize } = await statfs('.');
  if (bavail * bsize < 20 * 1024 ** 3) throw new Error('Free at least 20 GB of disk space for the iOS runtime.');
  const label = 'Downloading iOS Simulator';
  const measure = downloadMeter();
  progress(label);
  let previous;
  await run('/usr/bin/xcodebuild', ['-downloadPlatform', 'iOS', '-architectureVariant', 'arm64'], {
    timeout: 4 * 60 * 60_000,
    answer(tail) {
      const bytes = runtimeBytes(tail.trimEnd().split(/[\r\n]/).at(-1));
      if (!bytes || bytes[0] === previous) return;
      previous = bytes[0];
      if (previous >= bytes[1]) progress('Installing iOS Simulator');
      else progress(label, measure(...bytes));
    },
  });
}

async function setup(action, id) {
  if (action === 'list') return inventory();
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('The iOS simulator preview requires a Mac with Apple silicon.');
  }
  try {
    await run('/usr/bin/xcodebuild', ['-checkFirstLaunchStatus']);
    await run('/usr/bin/xcrun', ['--find', 'simctl']);
  } catch {
    throw new Error('Install and open Xcode, finish its setup, then select it in Xcode Settings → Locations → Command Line Tools.');
  }
  const device = id && await currentDevice(id);
  if (action === 'preview' && !device) throw new Error('This simulator is no longer saved. Ask the user to create one in Devices.');
  if (device && (action === 'stop' || action === 'delete')) {
    await stopDevice(id, device.udid);
    if (action === 'delete') await simctl('delete', device.udid);
  }
  if (action === 'delete') {
    await updateModel(id);
    return { state: 'deleted' };
  }
  let runtime = await runtimeFor(device || undefined);
  if (device && (!runtime || !device.isAvailable)) {
    throw new Error('This simulator’s iOS runtime is unavailable. Reinstall it in Xcode Settings → Components, or delete the simulator to start over.');
  }
  const needsEngine = !await engineReady('ios');
  if (!runtime && action === 'install') {
    await downloadRuntime();
    runtime = await runtimeFor();
    if (!runtime) throw new Error('Install a compatible iOS runtime in Xcode Settings → Components, then try again.');
  }
  if (!runtime || (id && needsEngine && action !== 'install')) {
    return { state: 'setup', needsRuntime: !runtime, needsEngine, hasFiles: !!device };
  }
  if (!id) {
    const models = await availableModels();
    if (!models.length) throw new Error('No compatible iPhone or iPad profiles were found in Xcode.');
    return { state: 'models', models, needsEngine };
  }
  if (action === 'check' || action === 'stop') return { state: 'ready', version: runtime.version };
  const model = device || (await availableModels()).find(entry => entry.id === id);
  if (!model) throw new Error('This model isn’t available in the installed iOS runtimes.');
  if (needsEngine) await installEngine('ios');
  return { state: 'prepared', device: device?.udid ?? await createDevice(model) };
}

try {
  report(await setup(process.argv[2], process.argv[3]));
} catch (error) {
  fail(error);
  process.exitCode = 1;
}
