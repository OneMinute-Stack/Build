import { mkdir, readFile, rm, statfs } from 'node:fs/promises';
import { join, resolve, delimiter } from 'node:path';
import { watchSdkDownload } from './download-progress.mjs';
import { downloadSize, exe, windows, present, progress, run, unpack } from './runtime.mjs';

// Command-line Tools 23+ changed the package IDs printed by sdkmanager.
// Hub 0.30 expects the semicolon-delimited IDs from 22.
const targets = {
  'darwin-arm64': ['mac_arm64', '835b62a26162b229b441d1f6d4680383815a270809eb33522c0d480fa5002c4e',
    'aarch64_mac', '848feb1906c7de79de4f8391636042193fbd46eff86e26299506c4656f62c260'],
  'darwin-x64': ['mac_x86_64', 'c5a6378ab5cf7e0d5701921405115befff13e9ff7417fb588389338f8bd050f3',
    'x64_mac', '10cee6ba4cd83fd4613a3f0bb3ef9dddd68c68d5f3ccfcc7e456707c9e1eafe0'],
  'linux-x64': ['linux', '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583',
    'x64_linux', '18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0'],
  'win32-x64': ['win', '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a',
    'x64_windows', 'e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1'],
};
const target = targets[process.platform + '-' + process.arch];
const sdk = resolve('sdk');
const tools = join(sdk, 'cmdline-tools/latest');
const batch = windows ? '.bat' : '';
const abi = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
export const runtime = 'system-images;android-36;default;' + abi;
const jre = resolve(process.platform === 'darwin' ? 'java/Contents/Home' : 'java');
const packages = {
  'platform-tools': ['adb' + exe],
  emulator: ['emulator' + exe, 'package.xml'],
  [runtime]: ['system.img', 'vendor.img', 'ramdisk.img', 'package.xml'],
};
export async function androidChecks() {
  if (!target) throw new Error('Android Emulator needs an Intel or Apple silicon Mac, or x64 Windows or Linux.');
  const missing = [];
  for (const [name, files] of Object.entries(packages)) {
    const dir = join(sdk, ...name.split(';'));
    if (!(await Promise.all(files.map(f => present(join(dir, f), f === 'system.img' ? 100_000_000 : 1)))).every(Boolean)) {
      missing.push(name);
    }
  }
  const properties = await readFile(join(tools, 'source.properties'), 'utf8').catch(() => '');
  const toolsReady = /^Pkg\.Revision=22\.0\s*$/m.test(properties) &&
    await present(join(tools, 'bin/avdmanager' + batch)) && await present(join(tools, 'bin/sdkmanager' + batch));
  const candidates = [jre, process.env.JAVA_HOME];
  if (process.platform === 'darwin') {
    candidates.push(await run('/usr/libexec/java_home', ['-F', '-v', '17+']).then(v => v.trim()).catch(() => ''));
  }
  // Avoid launching the macOS Java installer stub when no JVM is installed.
  const homes = candidates.filter(Boolean);
  if (process.platform !== 'darwin') homes.push(null);
  for (const home of homes) {
    const java = home ? join(home, 'bin/java' + exe) : 'java';
    const info = await run(java, ['-XshowSettings:properties', '-version'], { timeout: 5000 }).catch(() => '');
    const javaHome = info.match(/java\.home = (.+)/)?.[1].trim();
    if (javaHome && Number(info.match(/java\.specification\.version = (\d+)/)?.[1]) >= 17) {
      return { missing, toolsReady, javaHome };
    }
  }
  return { missing, toolsReady, javaHome: null };
}

export function androidEnv(javaHome) {
  const user = resolve('home/.android');
  return {
    ...process.env, JAVA_HOME: javaHome, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk,
    ANDROID_USER_HOME: user, ANDROID_EMULATOR_HOME: user, ANDROID_AVD_HOME: join(user, 'avd'),
    HOME: resolve('home'), USERPROFILE: resolve('home'),
    PATH: [join(sdk, 'platform-tools'), join(sdk, 'emulator'), join(javaHome, 'bin'), process.env.PATH].join(delimiter),
  };
}

export async function checkSpace() {
  const { bavail, bsize } = await statfs('.');
  if (bavail * bsize < 8 * 1024 ** 3) throw new Error('Free at least 8 GB of disk space for Android setup.');
}

// Only answer the specific SDK licence prompt the user approved. Other licences stay declined.
export function sdkLicenseAnswer(output) {
  if (!output.includes('Accept? (y/N)')) return;
  return /^License android-sdk-license:\s*$/m.test(output) ? 'y\n' : 'n\n';
}

export async function installAndroid({ javaHome, toolsReady, missing }) {
  const [os, hash, javaTarget, javaHash] = target;
  if (!javaHome) {
    const name = 'OpenJDK21U-jre_' + javaTarget + '_hotspot_21.0.13.1_2' + (windows ? '.zip' : '.tar.gz');
    await unpack('https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/' + name,
      javaHash, 'java', 'Downloading device tools');
    javaHome = jre;
  }
  if (!toolsReady) {
    await unpack('https://dl.google.com/android/repository/commandlinetools-' + os + '-15859902_latest.zip',
      hash, tools, 'Downloading Android tools', { strip: 0, inner: 'cmdline-tools' });
  }
  const env = androidEnv(javaHome);
  await mkdir(env.ANDROID_AVD_HOME, { recursive: true });
  for (const name of missing) {
    const label = name === runtime ? 'Android 16' : name === 'emulator' ? 'Android Emulator' : 'Android Platform Tools';
    progress('Preparing ' + label);
    // sdkmanager skips packages with stale package.xml files. Only repair Build-owned SDK files.
    await rm(join(sdk, ...name.split(';')), { recursive: true, force: true });
    const prefix = name === runtime ? abi + '-36_' : name === 'emulator' ? 'emulator-' : 'platform-tools_';
    const repository = 'https://dl.google.com/android/repository/' + (name === runtime ? 'sys-img/android/' : '');
    const stopTracking = await watchSdkDownload(join(sdk, '.temp'), prefix,
      file => downloadSize(repository + encodeURIComponent(file)),
      download => download ? progress('Downloading ' + label, download) : progress('Installing ' + label));
    try {
      const path = join(tools, 'bin/sdkmanager' + batch);
      const args = ['--sdk_root=' + sdk, name];
      if (windows && /[%!^"\r\n]/.test(sdk)) throw new Error('Unsupported characters in Android SDK path.');
      // These three packages use the Android SDK licence presented before Install.
      // Never run --licenses or accept unrelated licences.
      const output = await run(windows ? '"' + path + '"' : path, windows ? args.map(a => '"' + a + '"') : args,
        { env, shell: windows, answer: sdkLicenseAnswer, timeout: 3600_000 });
      if (!await present(join(sdk, ...name.split(';'), packages[name][0]))) {
        throw new Error(label + ' failed. ' + output.trim().slice(-250));
      }
    } finally {
      stopTracking();
    }
  }
}

export async function acceleration(javaHome) {
  const result = await run(join(sdk, 'emulator/emulator' + exe), ['-accel-check'],
    { env: androidEnv(javaHome), timeout: 15000 }).catch(error => error.message);
  if (!/accel:\s*0\s/i.test(result)) {
    throw new Error('Android needs hardware acceleration. ' + result.trim().slice(-240));
  }
}

// Use the actual SDK definitions. Wear, TV and automotive profiles require other system images.
export function parseModels(output) {
  const models = [];
  for (const block of output.split(/^\s*-{3,}\s*$/m)) {
    const id = block.match(/^\s*id:\s*\d+\s+or\s+"([^"\r\n]+)"/m)?.[1];
    const name = block.match(/^\s*Name\s*:\s*(.+)$/m)?.[1].trim();
    const tag = block.match(/^\s*Tag\s*:\s*(.+)$/m)?.[1].trim();
    if (!id || !name || (tag && tag !== 'default')) continue;
    models.push({ id, name, version: '16' });
  }
  return models.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

export async function androidModels(javaHome) {
  const path = join(tools, 'bin/avdmanager' + batch);
  if (windows && /[%!^"\r\n]/.test(path)) throw new Error('Unsupported characters in Android SDK path.');
  const models = parseModels(await run(windows ? '"' + path + '"' : path, ['list', 'device'], {
    env: androidEnv(javaHome), shell: windows,
  }));
  if (!models.length) throw new Error('No compatible models were found in the Android SDK.');
  return models;
}
