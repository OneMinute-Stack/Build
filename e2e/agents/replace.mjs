import { renameSync, writeFileSync } from 'node:fs';

/** Replace a file in one step, so another process never reads half of it. */
export function replaceFile(path, text) {
  const next = `${path}.${process.pid}`;
  writeFileSync(next, text);
  for (let tries = 0; ; tries++) {
    try { return renameSync(next, path); }
    catch (error) {
      // Windows refuses while the file is being read.
      if (process.platform !== 'win32' || tries === 100) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}
