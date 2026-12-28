import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

// One meter per archive. Smooth short bursts without averaging over the entire download.
export function downloadMeter() {
  let previous, rate, lastChange;
  return (bytes, total, now = performance.now()) => {
    if (!previous || bytes < previous.bytes) {
      rate = undefined;
      lastChange = now;
    } else if (now > previous.time) {
      const delta = bytes - previous.bytes;
      if (delta > 0) lastChange = now;
      const sample = delta * 1000 / (now - previous.time);
      rate = rate ? rate * 0.7 + sample * 0.3 : sample;
      if (now - lastChange > 3000) rate = 0;
    }
    previous = { bytes, time: now };
    const known = Number.isSafeInteger(total) && total > 0 && total >= bytes;
    return { bytes, total: known ? total : undefined, bytesPerSecond: rate ? Math.round(rate) : undefined };
  };
}

// sdkmanager downloads into .temp/PackageOperation*/ before extracting each ZIP.
// Match the active package and ignore unchanged archives from interrupted attempts.
async function archives(folder, prefix) {
  const files = new Map();
  for (const dir of await readdir(folder).catch(() => [])) {
    const path = join(folder, dir);
    for (const name of await readdir(path).catch(() => [])) {
      if (!name.startsWith(prefix) || !name.endsWith('.zip')) continue;
      const file = join(path, name);
      const info = await stat(file).catch(() => null);
      if (info) files.set(file, { name, bytes: info.size, modified: info.mtimeMs });
    }
  }
  return files;
}

export async function watchSdkDownload(folder, prefix, getSize, update) {
  const initial = await archives(folder, prefix);
  const measure = downloadMeter();
  let active, total, timer, stopped = false;
  async function sample() {
    const files = await archives(folder, prefix);
    if (stopped) return;
    if (!active) {
      for (const [path, file] of files) {
        const old = initial.get(path);
        if (old?.modified === file.modified && old.bytes === file.bytes) continue;
        active = path;
        // Size lookup runs alongside the download and must never block sdkmanager.
        getSize(file.name).then(size => { total = size; }).catch(() => {});
        break;
      }
    }
    if (active) {
      const file = files.get(active);
      if (!file || file.bytes === total) {
        update(null);
        return;
      }
      update(measure(file.bytes, total));
    }
    timer = setTimeout(sample, 500);
  }
  timer = setTimeout(sample, 250);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
