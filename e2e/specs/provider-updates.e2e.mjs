import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { journey, prepare, watch } from '../lib/journey.mjs';
import { button } from '../lib/chat.mjs';
import { exe } from '../lib/paths.mjs';

const pins = JSON.parse(readFileSync(new URL('../../scripts/agents/providers.json', import.meta.url)));
const empty = { installed: [], project: false };
const providers = app => join(app.data, 'providers');
const installed = (app, name) => readdirSync(providers(app)).some(file => file.startsWith(`${name}-${pins[name].version}-`));
const bar = name => ({ css: `progress[aria-label="${name} download"]` });
const old = agents => Promise.all(['claude', 'codex'].map(name => agents.managed(name, '0.0.1')));
async function upgrade(app, setup) {
  await app.invoke('storage_write', { key: 'oms.ide.last-installed-version', value: JSON.stringify('0.0.1') });
  // Finish staging the previous installation while Build is closed. The first
  // launch can still be scanning for updates when the home screen appears.
  await app.restart(setup);
  await watch(app);
}

journey('Managed agent updates', empty, step => {
  step('downloads only installed agents with newer pins, showing full progress across the release notes and home', async ({ app, main, agents }) => {
    await prepare(app);
    const { download, packages } = app.services.state;
    assert.deepEqual(download.requests, []);
    download.holdAt = 1 << 20;
    await upgrade(app, () => old(agents));
    await main.see('Update installed');
    for (const [name, title] of [['codex', 'Codex'], ['claude', 'Claude Code']]) {
      const percent = Math.floor(download.holdAt * 100 / packages[name + '.tgz'].length);
      await main.see(`Downloading ${title} ${pins[name].version}`);
      await main.until(async () => Number(await main.attribute(bar(title), 'value')) === percent, title + ' download percentage');
      await main.see(`${percent}%`);
      assert.equal((await app.invoke(name + '_auth_status')).connected, true);
    }
    await main.click(button('Got it'));
    await main.see(bar('Claude Code'));
    await main.see(bar('Codex'));
    download.holdAt = undefined;
    for (const title of ['Claude Code', 'Codex']) {
      await main.until(async () => await main.attribute(bar(title), 'value') === '100', title + ' at 100%');
    }
    await main.see('100%');
    await main.gone(bar('Codex'));
    await main.gone(bar('Claude Code'));
    assert.deepEqual(download.requests, [0, 0]);
    for (const name of ['claude', 'codex']) {
      assert.ok(installed(app, name));
      assert.equal((await app.invoke(name + '_auth_status')).connected, true);
    }
    assert.equal(agents.requests().some(({ kind }) => kind === 'login'), false);
  });
  step('another Build release with the same pins downloads nothing', async ({ app, main }) => {
    await upgrade(app);
    await main.see('Update installed');
    assert.deepEqual(await app.invoke('provider_updates'), {});
    assert.deepEqual(app.services.state.download.requests, [0, 0]);
  });
});

journey('Local agent versions', empty, step => {
  step('reuses local Claude at the target version and newer Codex without downloading', async ({ app, main, agents }) => {
    await prepare(app);
    await upgrade(app, async () => {
      await old(agents);
      await agents.setAccount('claude', { version: pins.claude.version });
      await agents.setAccount('codex', { version: '9.0.0' });
      // Each scripted CLI has its own launcher settings.
      await agents.place('claude', join(app.home, '.local', 'bin'));
      await agents.place('codex', join(app.home, '.npm-global', 'bin'));
    });
    for (const [name, folder] of [['claude', '.local'], ['codex', '.npm-global']]) {
      const choice = join(providers(app), '.' + name + '.path');
      await main.until(() => readFileSync(choice, 'utf8') === join(app.home, folder, 'bin', name + exe), 'use local ' + name);
      assert.equal(installed(app, name), false);
    }
    assert.deepEqual(app.services.state.download.requests, []);
  });
});

journey('Failed agent update', empty, step => {
  step('keeps the old agent usable after a bad download, then retries only that agent', async ({ app, main, agents }) => {
    await prepare(app);
    const { download, packages } = app.services.state, original = packages['claude.tgz'];
    packages['claude.tgz'] = Buffer.from(original).fill(0, 100, 200);
    await upgrade(app, async () => {
      await agents.managed('claude', '0.0.1');
      await agents.managed('codex', '9.0.0');
    });
    await main.see('Couldn’t update Claude Code');
    assert.equal(installed(app, 'claude'), false);
    assert.equal((await app.invoke('claude_auth_status', { again: true })).connected, true);
    assert.deepEqual(download.requests, [0]);
    packages['claude.tgz'] = original;
    await app.restart();
    await main.see('Updated Claude Code');
    assert.ok(installed(app, 'claude'));
    assert.deepEqual(download.requests, [0, 0]);
  });
});

journey('Interrupted Codex update', empty, step => {
  step('resumes just the remaining bytes and leaves the current Claude installation alone', async ({ app, main, agents }) => {
    await prepare(app);
    const { download } = app.services.state;
    download.holdAt = 1 << 20;
    await upgrade(app, async () => {
      await agents.managed('codex', '0.0.1');
      await agents.managed('claude');
    });
    await main.until(async () => Number(await main.attribute(bar('Codex'), 'value')) > 25, 'a partial Codex download');
    assert.equal(await main.count(bar('Claude Code')), 0);
    await app.crash();
    await main.until(() => download.requests.length === 2, 'the second request');
    assert.ok(download.requests[1] >= 1 << 20, 'the second request continues at the saved offset');
    download.holdAt = undefined;
    await main.see('Updated Codex');
    assert.ok(installed(app, 'codex'));
    assert.equal(download.requests.length, 2);
  });
});
