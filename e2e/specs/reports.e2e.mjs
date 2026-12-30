import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { go, journey, openProject, watch } from '../lib/journey.mjs';
import { createProject } from '../lib/project.mjs';
import { executable } from '../lib/paths.mjs';
import { releaseVersion } from '../../scripts/release-updates.mjs';

const button = name => ({ role: 'button', name });
const notice = { role: 'dialog', name: 'Help fix crashes in Build' };
const crashReports = { role: 'switch', name: 'Crash reports' };
const batches = app => app.services.received.filter(({ path }) => path === '/v1/diagnostics');
const events = app => batches(app).flatMap(({ body }) => body.events);
const folder = (app, name) => { const path = join(app.directory, 'diagnostics', name); return existsSync(path) ? readdirSync(path) : []; };
const choice = app => JSON.parse(readFileSync(join(app.directory, 'diagnostics', 'settings.json'), 'utf8'));
// The session's file says how far the start got. Windows does not let others read it while Build
// holds it, so there the test says it as well and waits for the answer.
const started = app => process.platform === 'win32' ? app.invoke('diagnostics_ready')
  : app.main.until(() => readFileSync(join(app.directory, 'diagnostics', 'sessions', folder(app, 'sessions')[0]), 'utf8').includes('ready'), 'the end of the start');
// Reports of a normal session leave after a quiet moment.
const arrival = 45_000;

journey('Report isolation', { project: false }, step => {
  step('keeps analytics and crash reporting off even when requested', async ({ app }) => {
    assert.equal(await app.invoke('telemetry_settings', { enabled: true }), false);
    assert.deepEqual(await app.invoke('diagnostics_settings', { enabled: true }), { enabled: false, noticed: true });
    await app.invoke('diagnostics_error', { name: 'BuildReleaseTest', source: 'error', location: null });
    assert.equal(existsSync(join(app.directory, 'diagnostics')), false);
    assert.equal(existsSync(join(app.data, 'telemetry-development.json')), false);
    assert.deepEqual(app.services.received, []);
  });
});

journey('Crash reports', { project: false, env: { BUILD_E2E_REPORTS: '1' }, known: /private notes/ }, step => {
  step('waits on this computer until the setting was on screen', async ({ app, main }) => {
    await watch(app);
    await main.see({ role: 'switch', name: /Send crash reports/ });
    // The step after this one leaves the introduction, so this error must arrive then.
    await main.eval(`(setTimeout(() => { throw new TypeError('private notes in /Users/someone/plan.txt'); }, 0), {})`);
    await main.until(() => folder(app, 'queue').length === 1, 'the report on disk');
    assert.deepEqual(app.services.received, [], 'nothing leaves the computer');
  });
  step('sends the kind of an error without its text, even with a wrong clock', async ({ app, main }) => {
    app.services.state.clock = 3 * 3600;
    await main.click(button('Skip'));
    await main.until(() => events(app).length === 1, 'the report', arrival);
    app.services.state.clock = 0;
    const [batch] = batches(app), [event] = batch.body.events;
    assert.equal(batch.invalid, undefined);
    assert.deepEqual([event.kind, event.type, event.role, event.phase, event.version], ['interface', 'TypeError', 'app', 'ready', releaseVersion()]);
    assert.equal(batch.body.os, { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform]);
    assert.match(batch.body.osVersion, /\d/);
    assert.doesNotMatch(JSON.stringify(batch.body), /private|someone|plan|Users|home/i, 'no private data');
    await main.until(() => folder(app, 'queue').length === 0, 'the sent report to be removed');
    assert.deepEqual(choice(app), { enabled: true, noticed: true });
  });
  step('notices a crash at the next start, but not a normal end', async ({ app, main }) => {
    await app.restart();
    assert.deepEqual(folder(app, 'queue'), [], 'closing Build is not a crash');
    assert.equal(folder(app, 'sessions').length, 1);
    // Give the page time to say that it is usable.
    await main.see(button(/Open a project/));
    await started(app);
    if (process.platform !== 'win32') {
      // Linux ends apps this way when the user logs out.
      app.child.kill('SIGTERM');
      assert.equal((await app.exited).signal, 'SIGTERM');
      assert.deepEqual(folder(app, 'sessions'), [], 'being asked to end is not a crash');
      app.bridge.close();
      await app.start();
      await started(app);
    }
    await app.crash();
    await main.until(() => events(app).some(({ type }) => type === 'unexpected_exit'), 'the report', arrival);
    const event = events(app).find(({ type }) => type === 'unexpected_exit');
    assert.deepEqual([event.kind, event.phase], ['session', 'ready']);
    assert.equal(folder(app, 'sessions').length, 1, 'only the running Build is left');
  });
  step('delivers a failed start before the process ends', async ({ app, main }) => {
    const child = spawn(executable, [], { env: { ...app.environment(), BUILD_E2E_RUN: 'not valid' }, stdio: 'ignore' });
    const code = await new Promise(resolve => child.once('exit', resolve));
    assert.notEqual(code, 0);
    await main.until(() => events(app).some(({ kind }) => kind === 'startup'), 'the report', 1000);
    const event = events(app).find(({ kind }) => kind === 'startup');
    assert.deepEqual([event.type, event.phase, event.message], ['panic', 'launch', 'Invalid test run.']);
    assert.match(event.location, /^src\/e2e\.rs:\d+$/);
  });
  step('asks people who already used Build, and shows a way out of a broken window', async ({ app, main }) => {
    const settings = join(app.directory, 'diagnostics', 'settings.json');
    await app.restart(() => rm(settings));
    await main.see(notice);
    assert.equal(existsSync(settings), false, 'nothing is decided yet');
    // React cannot remove a node that something else already removed.
    await main.eval(`(document.querySelector('dialog').remove(), {})`);
    await app.invoke('diagnostics_settings', { enabled: true });
    await main.see({ role: 'heading', name: 'Build ran into a problem' });
    await main.click(button('Reload window'));
    await main.see(button(/Open a project/));
    await main.until(() => events(app).some(({ message }) => message?.includes('error page')), 'the report', arrival);

    await app.restart(() => rm(settings));
    await main.see(notice);
    await main.click({ ...button('Don’t send'), within: { role: 'dialog' } });
    await main.gone(notice);
    assert.deepEqual(choice(app), { enabled: false, noticed: true });
  }, { timeout: 120_000 });
  step('keeps nothing while reports are off', async ({ app, main, documents }) => {
    assert.deepEqual([folder(app, 'queue'), folder(app, 'sessions')], [[], []]);
    assert.equal(existsSync(join(app.directory, 'diagnostics', 'key')), false);
    await app.crash();
    assert.deepEqual([folder(app, 'queue'), folder(app, 'sessions')], [[], []]);
    assert.equal(await main.count(notice), 0, 'the question comes once');
    await watch(app);
    await openProject(app, await createProject(documents, 'shop'));
    await go(app, 'Settings');
    await main.click(button(/^Privacy & Data/));
    await main.until(async () => !(await main.state(crashReports)).disabled, 'the setting');
    assert.equal((await main.state(crashReports)).checked, false);
    await main.click(crashReports);
    await main.until(() => choice(app).enabled, 'the saved choice');
    // Build saves the choice first and opens the session after it.
    await main.until(() => folder(app, 'sessions').length === 1, 'the session of this Build');
  });
});
