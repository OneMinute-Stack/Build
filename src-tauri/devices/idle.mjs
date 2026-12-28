import { setTimeout as sleep } from 'node:timers/promises';
import { run } from './runtime.mjs';

const minute = 60_000;
// App builds leave long gaps between two adb commands, so an agent's Pixel stays on for longer.
export const limits = { check: minute / 2, viewed: 5 * minute, adb: 30 * minute };

const shell = (device, command) => run('adb', ['-s', device, 'shell', command], { timeout: 10_000 });

// Every adb command goes through adbd, whichever agent, terminal or adb server sent it.
async function adbTraffic(device) {
  const output = await shell(device, 'su 0 cat /proc/$(pidof adbd)/io');
  return Number(output.match(/^rchar: (\d+)/m)[1]) + Number(output.match(/^wchar: (\d+)/m)[1]);
}

// Hub keeps recording the screen after its last viewer leaves. It starts a new recorder for the next one.
const stopRecorder = device => shell(device, 'pkill -P $(pgrep -f "[s]erve-emu-scrcpy")');

// Resolves to true once nobody has looked at the device or sent it adb commands for a while.
export async function untilUnused({ viewed, signal, device, traffic = () => adbTraffic(device), release = () => stopRecorder(device), time = limits }) {
  let limit = time.viewed, until = Date.now() + limit, watched = true, last, cost = Infinity;
  while (await sleep(time.check, true, { signal }).catch(() => false)) {
    if (viewed()) {
      watched = true;
      until = Math.max(until, Date.now() + limit);
      continue;
    }
    if (watched) {
      // Video also goes through adbd, so stop it before measuring.
      await release().catch(() => {});
      watched = false;
      last = undefined;
    }
    try {
      // Reading the counter costs the same each time. Anything above that is someone else.
      const before = await traffic(), after = await traffic();
      cost = Math.min(cost, after - before);
      if (Math.max(before - (last ?? before), after - before) > cost * 1.1) {
        limit = time.adb;
        until = Date.now() + limit;
      }
      last = after;
    } catch {
      continue; // Never put a device to sleep without knowing whether it is in use.
    }
    if (Date.now() >= until && !viewed()) return !signal.aborted;
  }
  return false;
}
