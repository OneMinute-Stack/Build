// All windows and views share what Build knows about an account. A provider's program
// only starts when nobody knows the answer, never because somebody looked at Build.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { answerProjectTrust, entry, go, journey } from '../lib/journey.mjs';
import { button, openChat, said, send, showChat } from '../lib/chat.mjs';
import { createProject } from '../lib/project.mjs';

const check = 'auth status --json';
const checks = agents => agents.started('claude').filter(args => args === check).length;
const card = name => ({ css: '.profile-card', text: name });
const section = name => ({ ...button(name), within: { role: 'navigation', name: 'Profile sections' } });
/** Returning to a window, again and again. Asking for the same afterwards waits for whatever that started. */
async function visit(app, pages, commands = ['claude_auth_status', 'codex_auth_status', 'claude_models', 'codex_models']) {
  for (const page of pages) await page.eval(`(Array.from({ length: 20 }, () => window.dispatchEvent(new Event('focus'))), {})`);
  for (const command of commands) await app.invoke(command);
}

journey('Shared accounts', { git: true }, step => {
  let second;
  step('asks Claude Code once for the chat, its models and the profile', async ({ app, main, agents }) => {
    await openChat(main, 'claude');
    await go(app, 'Profile');
    await main.see({ ...card('Claude Max'), text: /18% used/ }, 20_000);
    await main.see({ ...card('ChatGPT Pro'), text: /27% used/ }, 20_000);
    await main.click(section('Project tokens'));
    await main.see({ role: 'heading', name: 'Project tokens' }, 20_000);
    assert.equal(checks(agents), 1);
  });
  step('starts nothing when the user returns to a window', async ({ app, main, agents }) => {
    const before = { claude: agents.started('claude'), codex: agents.started('codex') };
    await visit(app, [main]);
    assert.deepEqual({ claude: agents.started('claude'), codex: agents.started('codex') }, before);
  });
  step('already knows the accounts in a second window', async ({ app, main, agents, documents }) => {
    const other = await createProject(documents, 'other shop', { 'other.txt': 'other\n' });
    await app.bridge.call('drop', { label: 'main', paths: [other.path] });
    const window = await main.until(async () => (await app.windows()).find(({ label }) => label !== 'main'), 'the second window', 20_000);
    second = app.page(window.label);
    await answerProjectTrust(app, other.path);
    await second.see(entry('other.txt'), 20_000);
    await second.click({ role: 'button', name: 'Profile', within: { role: 'navigation', name: 'Workspace tools' } });
    await second.click(section('Connected accounts'));
    await second.see(card('claude@example.com'), 20_000);
    await second.see(card('codex@example.com'));
    await visit(app, [main, second]);
    assert.equal(checks(agents), 1);
  });
  step('signs out and in for every window at once', async ({ main, agents }) => {
    await main.click(section('Connected accounts'));
    await main.click({ ...button('Disconnect'), within: card('claude@example.com') });
    await main.click({ ...button('Disconnect'), within: { role: 'dialog' } });
    await second.gone(card('claude@example.com'), 20_000);
    await main.click(button('Sign in through Claude Code'));
    await second.see({ role: 'region', name: 'Claude sign-in' }, 20_000);
    await main.until(() => agents.running('claude').includes('auth login'), 'the sign-in', 20_000);
    await agents.setAccount('claude', { connected: true });
    for (const page of [main, second]) await page.see(card('claude@example.com'), 20_000);
  });
  step('notices a sign-in that ended when a message fails', async ({ main, agents }) => {
    await showChat(main);
    await openChat(main, 'claude');
    await agents.setAccount('claude', { connected: false });
    await send(main, 'Are you there?');
    await main.see('Connect Claude Code in Build to complete native sign-in', 20_000);
    await second.gone(card('claude@example.com'), 20_000);
    assert.equal(await main.count(said('Finished: Are you there?')), 0);
  });
  step('stops asking a program that keeps failing, until the user wants it', async ({ app, main, agents }) => {
    await agents.setAccount('claude', { connected: true, broken: true });
    const status = again => app.invoke('claude_auth_status', { again });
    for (let i = 0; i < 5; i++) await assert.rejects(status(true), /too old or damaged/);
    const before = checks(agents);
    await visit(app, [main, second], ['codex_auth_status']);
    await assert.rejects(status(false), /too old or damaged/);
    assert.equal(checks(agents), before);
    await agents.setAccount('claude', { broken: false });
    assert.equal((await status(true)).connected, true);
    await second.see(card('claude@example.com'), 20_000);
  });
  step('ignores a finished check whose process ID has been reused', async ({ agents, main }) => {
    await main.until(() => !agents.running('claude').includes(check), 'the last account check to finish');
    const before = checks(agents);
    // Simulate the OS assigning an old check's PID to this unrelated test runner.
    const old = { agent: 'claude', id: 'finished', pid: process.pid, args: check.split(' ') };
    appendFileSync(join(agents.state, 'processes.jsonl'), JSON.stringify(old) + '\n');
    assert.equal(checks(agents), before + 1);
    assert.equal(agents.running('claude').includes(check), false);
  });
  step('leaves no check behind when Build quits', async ({ app, main, agents }) => {
    await agents.setAccount('claude', { hangs: true });
    const waiting = () => agents.running('claude').includes(check);
    await main.eval(`(window.__TAURI_INTERNALS__.invoke('claude_auth_status', { again: true }).catch(() => {}), {})`);
    await main.until(waiting, 'the check to start');
    await app.restart(async () => {
      await main.until(() => !waiting(), 'the check to stop');
      await agents.setAccount('claude', { hangs: false });
    });
  });
});
