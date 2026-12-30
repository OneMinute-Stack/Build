import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { copied, files, go, journey, openFile, replaceText, watch } from '../lib/journey.mjs';
import { approval, ask, asked, button, idle, models, pickModel, send, showChat } from '../lib/chat.mjs';
import { mod } from '../lib/page.mjs';
import { releaseVersion } from '../../scripts/release-updates.mjs';
import { canSandbox } from '../../scripts/agents/claude-coding.mjs';

const section = { role: 'region', name: 'Settings' };
const toggle = name => ({ role: 'switch', name, within: section });
const select = name => ({ role: 'combobox', name, within: section });
const row = text => ({ css: '.pref-row', text });
async function open(app, name) {
  if (!await app.main.count(section)) await go(app, 'Settings');
  await app.main.click({ role: 'button', name, within: { role: 'navigation', name: 'Settings categories' } });
  await app.main.see({ role: 'heading', name, within: section });
}

journey('Settings', { git: true, env: { BUILD_E2E_REPORTS: '1' } }, step => {
  step('changes the look at once, and keeps it after a restart', async ({ app, main }) => {
    await open(app, 'Appearance');
    const background = () => main.eval(`getComputedStyle(document.querySelector('.build-settings')).backgroundColor`);
    const dark = await background();
    await main.click(button(/Light$/));
    await main.until(async () => await background() !== dark, 'the light theme');
    await main.choose(select('UI scale'), '120%');
    await main.choose(select('Interface density'), 'Compact');
    await app.restart();
    await main.see(files, 20_000);
    await open(app, 'Appearance');
    assert.notEqual(await background(), dark);
    assert.equal((await main.state(button(/Light$/))).pressed, true);
    assert.equal(await main.value(select('Interface density')), 'Compact');
    await watch(app);
    await main.choose(select('UI scale'), '100%');
    await main.click(button(/Dark$/));
  });
  step('applies editor settings to open files', async ({ app, main, project }) => {
    await open(app, 'Editor');
    await main.choose(select('Tab size'), '4');
    await main.click(toggle('Format on save'));
    await main.click(toggle('Auto-save'));
    await project.write('wide.json', '{"a":1,"b":[1,2]}');
    await go(app, 'Explorer');
    await main.click(button('Refresh Explorer'));
    await openFile(app, 'wide.json');
    await replaceText(app, '{"changed":true}');
    await main.until(() => project.read('wide.json').includes('changed'), 'the automatic save');
    await main.press('s', mod);
    await main.until(() => project.read('wide.json').replace(/\r\n/g, '\n') === '{ "changed": true }\n', 'the formatted file', 20_000);
  });
  step('finds a setting by searching', async ({ app, main }) => {
    await open(app, 'General');
    await main.fill({ role: 'textbox', name: 'Search settings' }, 'telemetry');
    await main.see(toggle('Usage analytics'));
    await main.fill({ role: 'textbox', name: 'Search settings' }, 'nothing like this');
    await main.see('No matching settings');
    await main.click(button('Clear search'));
  });
  step('changes a shortcut, and refuses one that is taken', async ({ app, main }) => {
    await open(app, 'Keyboard Shortcuts');
    const change = button('Change Toggle Coding Agents');
    await main.click(change);
    await main.press('s', mod);
    await main.see(/Already used by/);
    await main.press('Escape');
    await main.click(change);
    await main.press('j', { ...mod, shiftKey: true });
    await main.see(button('Reset Toggle Coding Agents'));
    await main.press('j', { ...mod, shiftKey: true });
    await main.see({ role: 'region', name: 'Project chat' });
    await open(app, 'Keyboard Shortcuts');
    await main.click(button('Reset Toggle Coding Agents'));
    await main.gone(button('Reset Toggle Coding Agents'));
  });
  step('sends the user’s instructions, language and default model to the agent', async ({ app, main, agents }) => {
    await open(app, 'Agent Behavior');
    await main.fill({ role: 'textbox', name: 'Custom instructions' }, 'Always say please.');
    await open(app, 'General');
    await main.choose(select('Coding Agent replies'), 'Deutsch');
    await open(app, 'AI Providers');
    await main.see({ role: 'option', name: /^GPT-7 Codex Mini/, hidden: true, within: select('Codex model') });
    await main.choose(select('Codex model'), 'GPT-7 Codex Mini');
    await showChat(main);
    await ask(main, 'Hello agent');
    const turn = asked(agents, 'codex', 'turn').at(-1);
    assert.equal(turn.model, 'gpt-7-codex-mini');
    assert.match(JSON.stringify(turn), /Always say please\.[^]*Deutsch/);
  });
  step('declines installs and downloads when told to', async ({ app, main, agents }) => {
    await open(app, 'Permissions');
    await main.choose(select('Dependency installation'), 'Decline');
    await main.choose(select('Network requests'), 'Decline');
    await agents.script([{ when: 'Install it', steps: [{ run: 'npm install left-pad', ask: true }, { run: 'curl example.com', ask: true }, { say: 'Done trying.' }] }]);
    await showChat(main);
    await ask(main, 'Install it', 'Done trying.');
    assert.deepEqual(asked(agents, 'codex', 'ran').slice(-2).map(({ allowed }) => allowed), [false, false]);
    await open(app, 'Permissions');
    await main.choose(select('Dependency installation'), 'Ask');
    await main.choose(select('Network requests'), 'Ask');
  });
  step('does not start Claude when nothing can block its network requests', async ({ app, main, agents }) => {
    await open(app, 'Permissions');
    await main.choose(select('Network requests'), 'Decline');
    await showChat(main);
    await pickModel(main, models.claude);
    await send(main, 'Hello Claude');
    await main.see('can’t block network access', 20_000);
    // Choosing a model is a separate question that can only read (dontAsk).
    assert.deepEqual(asked(agents, 'claude', 'turn').filter(({ mode }) => mode !== 'dontAsk'), []);
    await open(app, 'Permissions');
    await main.choose(select('Network requests'), 'Ask');
    await showChat(main);
    await main.click(button('New chat'));
    await ask(main, 'Hello again');
  }, { skip: canSandbox() && 'Claude Code has a sandbox here' });
  step('lists and revokes saved approvals', async ({ app, main, agents }) => {
    await agents.script([{ when: 'Run lint', steps: [{ run: 'npm run lint', output: 'ok', ask: true }, { say: 'Linted.' }] }]);
    await showChat(main);
    await send(main, 'Run lint');
    await main.click({ ...button('Allow matches in this project'), within: approval });
    await idle(main);
    await open(app, 'Permissions');
    await main.click(button(/^Revoke npm run lint/));
    await main.see('No saved approvals');
    await showChat(main);
    await send(main, 'Run lint again');
    await main.click({ ...button('Decline'), within: approval });
    await idle(main);
  });
  step('shows what the app stores, exports a backup, deletes and restores', async ({ app, main }) => {
    await open(app, 'Privacy & Data');
    await main.click(button('Manage storage'));
    await main.see({ css: '.storage-item' }, 20_000);
    await main.fill({ role: 'textbox', name: 'Search records' }, 'preferences');
    await main.click({ css: '.storage-item button', nth: 0 });
    await main.see({ css: '.storage-item pre', text: 'Compact' });
    const backup = join(app.directory, 'backup.db');
    await main.click(button('Export backup'));
    await app.answer('save', backup);
    await main.until(() => statSync(backup, { throwIfNoEntry: false })?.size > 1000, 'the backup', 20_000);
    await main.fill({ role: 'textbox', name: 'Search records' }, '');
    await main.see({ css: '.storage-item' });
    const count = async () => Number(/(\d+) records/.exec(await main.text({ css: '.storage-manager' }))[1]);
    const before = await count();
    await main.click({ role: 'checkbox', name: /^Select (?!page)/, nth: 0 });
    await main.click(button('Delete (1)'));
    await main.click({ ...button('Cancel'), within: { css: '.storage-confirm' } });
    await main.click(button('Delete (1)'));
    await main.click(button('Delete permanently'));
    await main.until(async () => await count() === before - 1, 'the record to be deleted', 20_000);
    await main.click(button('Restore missing data'));
    await app.answer('file', backup);
    await main.until(async () => await count() >= before, 'the record to come back', 20_000);
    await main.click(button('Optimize database'));
    await main.until(async () => !(await main.state(button('Optimize database'))).disabled, 'the database to be ready', 20_000);
  });
  step('sends analytics only while they are allowed', async ({ app, main }) => {
    assert.deepEqual(app.services.received.filter(({ path }) => path.startsWith('/v1/telemetry')), [], 'development copies start with analytics off');
    await main.click(toggle('Usage analytics'));
    await main.until(async () => (await main.state(toggle('Usage analytics'))).checked, 'analytics to be on');
    await main.until(() => app.services.received.some(({ path }) => path.startsWith('/v1/telemetry')), 'the first report', 45_000);
    const [report] = app.services.received.filter(({ path }) => path.startsWith('/v1/telemetry'));
    assert.equal(report.invalid, undefined);
    assert.deepEqual(Object.keys(report.body).sort(), ['activeSeconds', 'buildVersion', 'date', 'firstLaunchDate', 'installationId', 'os']);
    assert.equal(report.body.os, { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform]);
    assert.equal(report.body.buildVersion, releaseVersion());
    assert.doesNotMatch(JSON.stringify(report.body), /shop|example\.com|home|Hello agent/i, 'no private data');
    await main.click(toggle('Usage analytics'));
    await main.until(async () => !(await main.state(toggle('Usage analytics'))).checked, 'analytics to be off');
  }, { timeout: 90_000 });
  step('reports the new version at the first launch after an update', async ({ app, main }) => {
    const saved = join(app.data, 'telemetry-development.json');
    const reports = () => app.services.received.filter(({ path }) => path === '/v1/telemetry').map(({ body }) => body);
    const [yesterday, today] = [1, 0].map(days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10));
    const client = { os: { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform], buildVersion: '0.0.1' };
    const before = reports().length;
    // What an older version leaves behind: yesterday's total is waiting, today was already reported.
    await app.restart(() => writeFile(saved, JSON.stringify({ enabled: true, usage: {
      installation_id: '00000000-0000-4000-8000-000000000001', first_launch_date: yesterday,
      days: { [yesterday]: { millis: 60_000, sent_seconds: 5, client }, [today]: { millis: 12_000, sent_seconds: 5, client } },
    } })));
    // Less than the pause of thirty seconds between two looks, and of five minutes between two reports.
    await main.until(() => reports().length === before + 2, 'the new version', 20_000);
    const [total, update] = reports().slice(before);
    assert.deepEqual([total.date, total.activeSeconds, total.buildVersion], [yesterday, 60, '0.0.1']);
    assert.deepEqual([update.date, update.buildVersion], [today, releaseVersion()], 'the newest report has the newest version');
    await main.until(() => JSON.parse(readFileSync(saved, 'utf8')).usage.reported_client?.buildVersion === releaseVersion(), 'the version to be remembered');
    await main.see(files, 20_000);
    await watch(app);
    await open(app, 'Privacy & Data');
    await main.click(toggle('Usage analytics'));
    await main.until(async () => !(await main.state(toggle('Usage analytics'))).checked, 'analytics to be off');
  }, { timeout: 90_000 });
  step('copies diagnostics and closes with Escape', async ({ app, main }) => {
    await open(app, 'Advanced');
    await main.click(button('Copy details'));
    await main.until(async () => /^Build \d+\.\d+/.test(await copied(app) ?? ''), 'the copied details');
    await main.click(toggle('Debug details'));
    await main.see('Device pixel ratio');
    await main.press('Escape', undefined, button('Copied'));
    await main.gone(section);
  });
});
