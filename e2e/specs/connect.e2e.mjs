// Connecting Codex and Claude Code on a computer that has neither.
import assert from 'node:assert/strict';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copied, go, journey, watch } from '../lib/journey.mjs';
import { ask, asked, pickModel, showChat } from '../lib/chat.mjs';
import { exe } from '../lib/paths.mjs';

const button = name => ({ role: 'button', name });
const signIn = name => ({ role: 'region', name: name + ' sign-in' });
const MB = 1 << 20;
const nothing = { connected: [], installed: [] };
const providers = app => { const folder = join(app.data, 'providers'); return existsSync(folder) ? readdirSync(folder) : []; };
const installer = app => app.processes().filter(command => command.includes('install-provider'));
/** Build must not leave anything running for a provider nobody is signed in to. */
const nothingRuns = (main, app) => main.until(() => {
  const helpers = app.processes().filter(command => /install-provider|run-attached/.test(command));
  const left = [...helpers, ...app.agents.running('codex'), ...app.agents.running('claude')];
  if (left.length) throw new Error('Still running: ' + left.join(' | '));
  return true;
}, 'everything to stop');
/** Claude Code starts a moment after Build shows that it waits for the browser. */
const claudeWaits = (main, agents) => main.until(() => agents.running('claude').join() === 'auth login', 'Claude Code’s own sign-in');

journey('First connection', { ...nothing, project: false }, step => {
  const download = app => app.services.state.download;
  step('shows how far a missing provider is, and cancels at once', async ({ app, main }) => {
    download(app).holdAt = 2 * MB;
    for (let i = 0; i < 2; i++) await main.click(button('Continue'));
    await main.click(button('Connect Claude Code'));
    await main.see('Downloading Claude Code');
    const bar = { css: '.sign-in-status progress' };
    await main.until(async () => Number(await main.attribute(bar, 'value')) > 20, 'the progress');
    await main.see(/\d MB \/ \d(\.\d)? MB/);
    assert.equal(installer(app).length, 1);
    await main.click(button('Cancel Claude Code sign-in'));
    await main.see(button('Connect Claude Code'));
    await nothingRuns(main, app);
    assert.deepEqual(providers(app).filter(name => name.startsWith('.install-')), [], 'no half-installed files');
  });
  step('continues the download, also when the connection drops', async ({ app, main, agents }) => {
    download(app).holdAt = undefined;
    download(app).cutAt = 2.5 * MB;
    await main.click(button('Connect Claude Code'));
    await main.see('Finish signing in to Claude Code in your browser', 20_000);
    const { requests } = download(app);
    assert.equal(requests.length, 3);
    assert.equal(requests[0], 0);
    assert.ok(requests[1] >= MB && requests[2] > requests[1], 'Build started again: ' + requests);
    assert.deepEqual(providers(app).filter(name => name.startsWith('.download-') || name.startsWith('.install-')), []);
    await claudeWaits(main, agents);
  });
  step('opens the sign-in page again when asked', async ({ app, main, agents }) => {
    const logins = () => agents.requests().filter(({ agent, kind }) => agent === 'claude' && kind === 'login').length;
    await main.until(() => logins() === 1, 'the first page');
    await main.click(button('Open sign-in page again'));
    await main.until(() => logins() === 2, 'the second page');
    await claudeWaits(main, agents);
    assert.equal(download(app).requests.length, 3, 'nothing is downloaded twice');
  });
  step('signs in with a copied link and a code when no browser opened', async ({ app, main, agents }) => {
    await watch(app);
    const code = { role: 'textbox', name: 'Code from the sign-in page' };
    const paste = async text => { await main.fill(code, text); await main.click(button('Finish')); };
    assert.equal(await main.count(code), 0);
    await main.click(button('Copy link'));
    await main.see(code);
    const link = await copied(app);
    assert.match(link, /^https:\/\/claude\.ai\/oauth\/authorize\?e2e=\d+$/);
    // Claude Code ignores half a code, so Build has to say it.
    await paste('good');
    await main.see({ role: 'alert', text: 'including the # in the middle' });
    await paste('wrong#code');
    await main.see({ role: 'alert', text: 'Claude Code didn’t accept the code' }, 20_000);
    await nothingRuns(main, app);
    await main.click(button('Connect Claude Code'));
    await main.click(button('Copy link'));
    const next = await main.until(async () => { const text = await copied(app); return text !== link && text; }, 'a new link');
    await paste(` good#${next.split('=').at(-1)} `);
    await main.see('Claude Max', 20_000);
    assert.deepEqual(agents.requests().filter(({ kind }) => kind === 'code').map(({ code }) => code.split('#')[0]), ['wrong', 'good']);
    await nothingRuns(main, app);
    await agents.setAccount('claude', { connected: false });
    await app.invoke('claude_auth_status', { again: true });
    await main.click(button('Connect Claude Code'));
    await main.see('Finish signing in to Claude Code in your browser');
  });
  step('explains a sign-in that failed and leaves nothing running', async ({ app, main, agents }) => {
    await agents.setAccount('claude', { declined: true });
    await main.see({ role: 'alert', text: 'Claude Code sign-in didn’t finish' }, 20_000);
    await nothingRuns(main, app);
    // Coming back to the window asks for the status again. The reason must stay.
    await main.eval(`(window.dispatchEvent(new Event('focus')), {})`);
    await nothingRuns(main, app);
    await main.see({ role: 'alert', text: 'Claude Code sign-in didn’t finish' });
    await agents.setAccount('claude', { declined: false });
    await main.click(button('Connect Claude Code'));
    await main.see('Finish signing in to Claude Code in your browser');
    await agents.setAccount('claude', { connected: true });
    await main.see('Claude Max', 20_000);
    assert.equal(await main.count({ role: 'alert' }), 0);
  });
  step('connects both providers at the same time', async ({ app, main, agents }) => {
    await agents.setAccount('claude', { connected: false });
    await app.invoke('claude_auth_status', { again: true });
    await main.click(button('Connect Codex'));
    await main.click(button('Connect Claude Code'));
    await main.see('Finish signing in to Codex in your browser', 20_000);
    await main.see('Finish signing in to Claude Code in your browser');
    assert.match((await app.opened()).at(-1), /^https:\/\/auth\.openai\.com\//);
    await main.click(button('Cancel Claude Code sign-in'));
    await main.click(button('Cancel Codex sign-in'));
    await main.see(button('Connect Codex'));
    await nothingRuns(main, app);
  });
  step('stops both sign-ins when Build quits', async ({ app, main, agents }) => {
    await main.click(button('Connect Claude Code'));
    await claudeWaits(main, agents);
    await main.click(button('Connect Codex'));
    await main.see('Finish signing in to Codex in your browser');
    await app.restart(() => nothingRuns(main, app));
  });
});

journey('Existing agents', { ...nothing, project: false }, step => {
  const requests = app => app.services.state.download.requests;
  step('uses a Claude Code that works and downloads nothing', async ({ app, main, agents }) => {
    // The first one in the usual folders is too old.
    await agents.place('claude', join(app.home, '.local', 'bin'), 'outdated');
    await agents.place('claude', join(app.home, '.npm-global', 'bin'));
    for (let i = 0; i < 2; i++) await main.click(button('Continue'));
    await main.click(button('Connect Claude Code'));
    await main.see('Finish signing in to Claude Code in your browser', 20_000);
    assert.equal(agents.requests().filter(({ agent }) => agent === 'outdated').length > 0, true, 'Build tried the first one');
    assert.deepEqual(requests(app), []);
    assert.equal(readFileSync(join(app.data, 'providers', '.claude.path'), 'utf8'), join(app.home, '.npm-global', 'bin', 'claude' + exe));
    await agents.setAccount('claude', { connected: true });
    await main.see('Claude Max', 20_000);
  });
  step('installs Codex when the one on this computer is too old', async ({ app, main, agents }) => {
    await agents.place('codex', join(app.home, '.volta', 'bin'), 'outdated');
    await main.click(button('Connect Codex'));
    await main.see('Finish signing in to Codex in your browser', 20_000);
    assert.deepEqual(requests(app), [0]);
    await main.click(button('Cancel Codex sign-in'));
    await main.see(button('Connect Codex'));
    await nothingRuns(main, app);
  });
});

journey('Older Claude Code', { installed: ['codex'] }, step => {
  step('upgrades Claude Code for an open chat without signing out or changing the external installation', async ({ app, main, agents }) => {
    const folder = join(app.home, '.local', 'bin');
    await agents.setAccount('claude', { oldExecutable: join(folder, 'claude' + exe) });
    await agents.place('claude', folder);
    await app.invoke('claude_auth_status', { again: true });
    await showChat(main);
    await pickModel(main, /^Opus 5\.5$/);
    await ask(main, 'Before updating');
    const first = asked(agents, 'claude', 'turn').at(-1);
    assert.equal(first.executable, join(folder, 'claude' + exe));
    await go(app, 'Profile');
    await main.click(button('Connected accounts'));
    await main.see('claude@example.com');
    assert.deepEqual(app.services.state.download.requests, []);
    const update = button('Update Claude Code for Build');
    await main.click(update);
    await main.gone(update, 20_000);
    assert.deepEqual(app.services.state.download.requests, [0]);
    assert.ok(providers(app).some(name => name.startsWith('claude-')));
    assert.ok(existsSync(join(folder, 'claude' + exe)));
    await main.see('claude@example.com');
    assert.equal(agents.started('claude').includes('auth login'), false);
    await main.click(button('Close Profile'));
    await main.see({ ...button('Chat model'), text: 'Opus 5.6' });
    await ask(main, 'After updating');
    const next = asked(agents, 'claude', 'turn').at(-1);
    assert.equal(next.session, first.session);
    assert.equal(next.executable, join(app.data, 'providers', providers(app).find(name => name.startsWith('claude-')), 'claude' + exe));
  });
});

journey('Provider problems', nothing, step => {
  const alert = (name, text) => ({ role: 'alert', within: signIn(name), text });
  step('explains a damaged download and gets a new one', async ({ app, main }) => {
    const { packages, download } = app.services.state, good = packages['codex.tgz'];
    packages['codex.tgz'] = Buffer.from(good).fill(0, 100, 200);
    await go(app, 'Profile');
    await main.click(button('Connect ChatGPT'));
    await main.see(alert('ChatGPT', 'The Codex download was damaged'), 20_000);
    await nothingRuns(main, app);
    assert.deepEqual(providers(app).filter(name => name.startsWith('.download-')), []);
    packages['codex.tgz'] = good;
    await main.click({ ...button('Try again'), within: signIn('ChatGPT') });
    await main.see({ ...signIn('ChatGPT'), text: 'Finish signing in to Codex' }, 20_000);
    assert.deepEqual(download.requests, [0, 0]);
  });
  step('refuses a program that its vendor did not publish', async ({ app, main }) => {
    const file = join(app.directory, 'packages.json'), offered = readFileSync(file, 'utf8'), changed = JSON.parse(offered);
    changed.claude.vendor.program = '0'.repeat(64);
    writeFileSync(file, JSON.stringify(changed));
    await main.click({ ...button('Connected accounts'), within: { role: 'navigation', name: 'Profile sections' } });
    await main.click(button('Sign in through Claude Code'));
    await main.see(alert('Claude', 'The Claude Code download was damaged'), 20_000);
    assert.deepEqual(providers(app).filter(name => /claude/.test(name) && name !== '.claude.lock'), []);
    writeFileSync(file, offered);
  });
  step('says when another program blocks the new files, and continues by itself', async ({ app, main, agents }) => {
    const { download } = app.services.state, folder = join(app.data, 'providers');
    Object.assign(download, { holdAt: 2 * MB, requests: [] });
    await main.click({ ...button('Try again'), within: signIn('Claude') });
    await main.until(() => providers(app).some(name => name.startsWith('.download-claude-')), 'the download');
    const staging = providers(app).find(name => name.startsWith('.install-claude-'));
    let unblock;
    if (process.platform === 'win32') {
      // Windows cannot move a folder while a file in it is open.
      mkdirSync(join(folder, staging, 'package'));
      const open = openSync(join(folder, staging, 'package', 'scanned'), 'w');
      unblock = () => closeSync(open);
    } else { chmodSync(folder, 0o500); unblock = () => chmodSync(folder, 0o700); }
    try {
      download.holdAt = undefined;
      await main.see({ ...signIn('Claude'), text: 'Another program is still checking the new files' }, 20_000);
    } finally { unblock(); }
    await main.see({ ...signIn('Claude'), text: 'Finish signing in to Claude Code' }, 20_000);
    assert.equal(download.requests.length, 1);
    await claudeWaits(main, agents);
    await main.click({ ...button('Cancel sign-in'), within: signIn('Claude') });
    await main.gone(signIn('Claude'));
    await main.until(() => !agents.running('claude').length, 'Claude Code to stop');
  });
  step('stops Codex when its sign-in fails', async ({ app, main, agents }) => {
    assert.equal(agents.running('codex').length, 1);
    await agents.setAccount('codex', { declined: true });
    await main.see(alert('ChatGPT', 'The ChatGPT sign-in was declined'), 20_000);
    await nothingRuns(main, app);
    await agents.setAccount('codex', { declined: false });
    await main.click({ ...button('Try again'), within: signIn('ChatGPT') });
    await main.see({ ...signIn('ChatGPT'), text: 'Finish signing in to Codex' }, 20_000);
    await agents.setAccount('codex', { connected: true });
    await main.see({ css: '.profile-card', text: 'ChatGPT Pro' }, 20_000);
    assert.equal(agents.running('codex').filter(args => args.includes('app-server')).length, 1);
  });
});

// Start with Claude absent. Deleting a just-used executable from a running
// session races with the account refresh and Windows can keep it locked.
journey('Provider crash recovery', { installed: ['codex'], connected: ['codex'] }, step => {
  step('stops a download when Build crashes, and continues it later', async ({ app, main }) => {
    await go(app, 'Profile');
    await main.click(button('Connected accounts'));
    const { download } = app.services.state;
    Object.assign(download, { holdAt: 2 * MB, requests: [] });
    await main.click(button('Sign in through Claude Code'));
    await main.see({ ...signIn('Claude'), text: 'Downloading Claude Code' });
    await main.until(() => providers(app).some(name => name.startsWith('.install-claude-')), 'the installation');
    await app.crash();
    await main.until(() => !installer(app).length, 'the download to stop');
    download.holdAt = undefined;
    await app.invoke('claude_login');
    await main.until(async () => (await app.invoke('claude_auth_status')).progress?.step === 'browser', 'the sign-in', 20_000);
    assert.ok(download.requests[1] > MB, 'Build started again: ' + download.requests);
    assert.deepEqual(providers(app).filter(name => name.startsWith('.download-') || name.startsWith('.install-')), []);
  });
  step('stops the sign-ins when Build crashes', async ({ app, main, agents }) => {
    await agents.setAccount('codex', { connected: false });
    await app.invoke('codex_login');
    await main.until(async () => (await app.invoke('codex_auth_status')).progress?.step === 'browser', 'the sign-in', 20_000);
    await claudeWaits(main, agents);
    await app.crash();
    await nothingRuns(main, app);
  });
});
