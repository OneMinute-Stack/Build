// A microphone that hears a voice. Linux gets a virtual one, so the permission and
// the capture are real. macOS and Windows ask the person at the computer before an
// app may listen, so the page's microphone is replaced there.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { until } from './page.mjs';

/** A low, wavering tone. Build does not upload recordings without speech. */
function voice(rate, seconds) {
  const sound = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) {
    const time = i / rate;
    sound.writeInt16LE(Math.round((2 * ((time * 160) % 1) - 1) * (.55 + .35 * Math.sin(2 * Math.PI * 4 * time)) * 12_000), i * 2);
  }
  return sound;
}

const installed = name => (process.env.PATH ?? '').split(delimiter).some(folder => existsSync(join(folder, name)));

/** The environment that connects an app to the virtual microphone, or nothing. */
export async function virtualMicrophone() {
  if (process.platform !== 'linux' || !installed('pulseaudio')) return;
  const folder = mkdtempSync(join(tmpdir(), 'build-e2e-mic-')), socket = join(folder, 'socket'), pipe = join(folder, 'pipe'), sound = join(folder, 'voice');
  writeFileSync(sound, voice(44_100, 4));
  const options = { stdio: 'ignore', env: { ...process.env, HOME: folder, XDG_RUNTIME_DIR: folder, XDG_CONFIG_HOME: folder } };
  const server = spawn('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no',
    '-L', `module-native-protocol-unix auth-anonymous=1 socket=${socket}`, '-L', 'module-null-sink sink_name=speaker',
    '-L', `module-pipe-source source_name=microphone file=${pipe} format=s16le rate=44100 channels=1 source_properties=device.class=sound`], options);
  await until(() => existsSync(socket) && existsSync(pipe), 'the virtual microphone');
  const speaker = spawn('sh', ['-c', 'while cat "$1"; do :; done > "$2"', 'sh', sound, pipe], options);
  for (const child of [server, speaker]) child.unref();
  process.once('exit', () => { server.kill(); speaker.kill(); rmSync(folder, { recursive: true, force: true }); });
  return { PULSE_SERVER: `unix:${socket}` };
}

/** Replace the page's microphone. Everything after it is real. */
export const replaceMicrophone = page => page.eval(`(Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
  const context = new AudioContext(), output = context.createMediaStreamDestination(), voice = context.createOscillator(), wobble = context.createOscillator(), depth = context.createGain(), level = context.createGain();
  voice.type = 'sawtooth'; voice.frequency.value = 160; wobble.frequency.value = 4; depth.gain.value = .3; level.gain.value = .5;
  wobble.connect(depth).connect(level.gain); voice.connect(level).connect(output); voice.start(); wobble.start(); await context.resume();
  return output.stream;
} } }), {})`);

/** The loudest sample of a recording, from 0 to 1. */
export function loudness(wav) {
  let peak = 0;
  for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return peak / 32_768;
}
