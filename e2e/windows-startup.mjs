// Run only on the dedicated diagnostic branch. Every attempt gets a new
// profile and must show and advance past the welcome page within normal limits.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launch } from './lib/app.mjs';
import { reports } from './lib/paths.mjs';

await mkdir(reports, { recursive: true });
const results = [];
export async function check(name, useDefaultWebview) {
  const started = Date.now();
  let app;
  const result = { name, started: new Date(started).toISOString() };
  results.push(result);
  try {
    const env = useDefaultWebview ? { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: undefined } : {};
    app = await launch({ env });
    result.pid = app.child.pid;
    result.startupMs = Date.now() - started;
    await app.main.see({ role: 'heading', name: 'Your entire product, in one workspace.' });
    await app.main.click({ role: 'button', name: 'Continue' });
    await app.main.see({ role: 'heading', name: 'From idea to working product.' });
    result.interactiveMs = Date.now() - started;
    const exit = await app.quit();
    if (exit.code !== 0) throw new Error('Unexpected exit ' + JSON.stringify(exit));
    if (app.log.includes('script callback timed out') || app.log.includes('WebView2 ProcessFailed') || app.log.includes('panicked at')) throw new Error('WebView or application failure during launch');
  } catch (error) {
    process.exitCode = 1;
    result.error = error.message;
    console.error('::error::' + name + ' ' + error.message.replaceAll('\n', ' '));
  } finally {
    if (app) {
      result.events = app.log.split(/\r?\n/).filter(line => line.startsWith('[startup'));
      await app.dispose();
    }
    console.log(JSON.stringify(result));
    await writeFile(join(reports, name + '.json'), JSON.stringify(result, null, 2));
  }
}

if (process.argv[1] === import.meta.filename) {
  for (let round = 1; round <= 10; round++) {
    for (const defaults of round % 2 ? [true, false] : [false, true]) {
      const group = (defaults ? 'default' : 'ci') + '-' + round;
      await check(group + '-single', defaults);
      await Promise.all([check(group + '-pair-a', defaults), check(group + '-pair-b', defaults)]);
    }
  }
  console.log('First starts:', results.length, 'Failures:', results.filter(result => result.error).length);
}
