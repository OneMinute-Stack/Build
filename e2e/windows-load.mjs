import { spawn } from 'node:child_process';
import { cpus, freemem, totalmem } from 'node:os';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { check } from './windows-startup.mjs';
import { reports } from './lib/paths.mjs';

const samples = [];
function sample() {
  const cores = cpus(), times = cores.map(core => core.times);
  samples.push({ time: Date.now(), ram: freemem(), totalRam: totalmem(), cpus: cores.length,
    idle: times.reduce((n, t) => n + t.idle, 0),
    total: times.reduce((n, t) => n + t.user + t.nice + t.sys + t.idle + t.irq, 0) });
}
sample();
const timer = setInterval(sample, 1000);
timer.unref();
await check('baseline', false);
const workloads = ['accounts', 'agents', 'connect', 'editor', 'files', 'git', 'profile', 'provider-updates', 'research', 'search'];
let active = true;
const work = (async () => {
  for (const name of workloads) {
    console.log('Work started', name, Date.now());
    const child = spawn(process.execPath, ['--test', '--test-force-exit', '--test-reporter=spec', 'e2e/specs/' + name + '.e2e.mjs'], { stdio:'inherit' });
    const code = await new Promise((resolve, reject) => child.once('close', resolve).once('error', reject));
    if (code !== 0) process.exitCode = 1;
    console.log('Work finished', name, Date.now(), code);
  }
})().finally(() => { active = false; });
for (let i=1; active && i<=40; i++) await check('overlap-' + i, false);
await work;
await check('after', false);
clearInterval(timer);
sample();
await writeFile(join(reports, 'host.json'), JSON.stringify(samples));
for (const name of await readdir(reports)) {
  if (!name.startsWith('timeline-')) continue;
  const row = JSON.parse(await readFile(join(reports, name)));
  if (row.events.some(line => /script callback timed out|WebView2 ProcessFailed/.test(line))) {
    process.exitCode = 1;
    console.error('::error::WebView2 failure in ' + name);
  }
}
