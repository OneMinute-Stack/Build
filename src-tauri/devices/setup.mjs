import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { emulatorExited } from './graphics.mjs';
import { avdName, inventory, savedModels, updateModel } from './virtual.mjs';
import { androidChecks, androidModels, checkSpace, installAndroid, acceleration } from './android.mjs';
import { cancelSetup, fail, report, engineReady, installEngine } from './runtime.mjs';

// Let the process exit normally after setup, and cancel downloads if Build goes away.
process.stdin.once('end', cancelSetup).resume().unref?.();
process.stdout.on('error', cancelSetup);

async function setup(action, id) {
  if (action === 'list') return inventory();
  if (action === 'delete') {
    if (!id) throw new Error('Choose an emulator to delete.');
    const path = join('home/.android/avd', avdName(id));
    if (!await emulatorExited(path + '.avd')) throw new Error('This emulator is still running. Stop it and try again.');
    await rm(path + '.avd', { recursive: true, force: true });
    await rm(path + '.ini', { force: true });
    await updateModel(id);
    return { state: 'deleted' };
  }
  let android = await androidChecks();
  const engine = await engineReady();
  const needsSdk = !android.toolsReady || android.missing.length > 0;
  const install = needsSdk || !android.javaHome || !engine;
  const permitted = action === 'accept' || (action === 'install' && !needsSdk);
  if (!id && android.toolsReady && android.javaHome) {
    return { state: 'models', models: await androidModels(android.javaHome), needsSdk, needsEngine: !engine };
  }
  if (!id && action === 'accept') {
    await checkSpace();
    await installAndroid({ ...android, missing: [] });
    return setup('check');
  }
  if (action === 'check' || (install && !permitted) || !id) {
    const hasFiles = (await readdir('.')).length > 0;
    return { state: install ? 'setup' : 'ready', needsSdk, needsJava: !android.javaHome, needsEngine: !engine, hasFiles };
  } else {
    if (needsSdk) await checkSpace();
    if (!engine) await installEngine();
    if (install) {
      await installAndroid(android);
      android = await androidChecks();
      if (!android.toolsReady || android.missing.length || !android.javaHome) {
        throw new Error('Android setup is incomplete. Retry to repair the missing components.');
      }
    }
    await acceleration(android.javaHome);
    const saved = (await savedModels()).find(item => item.id === id);
    if (!saved && action === 'preview') throw new Error('This emulator is no longer saved. Ask the user to create one in Devices.');
    if (!saved) {
      const model = (await androidModels(android.javaHome)).find(item => item.id === id);
      if (!model) throw new Error('This model isn’t available in the Android SDK.');
      await updateModel(id, model);
    }
    return { state: 'prepared', javaHome: android.javaHome };
  }
}

try {
  report(await setup(process.argv[2], process.argv[3]));
} catch (error) {
  fail(error);
  process.exitCode = 1;
}
