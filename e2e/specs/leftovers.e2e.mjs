// Agents finish their answer without Build, but nothing may stay behind for good.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ask, asked, openChat, said, send, showChat } from '../lib/chat.mjs';
import { answerProjectTrust, entry, journey } from '../lib/journey.mjs';
import { until } from '../lib/page.mjs';
import { createProject } from '../lib/project.mjs';

const patience = 1500;
const nothing = app => until(() => !app.processes().length, 'every agent to end', 30_000).catch(error => { throw new Error(`${error.message}\n${app.processes().join('\n')}`); });
const server = (app, name) => app.processes().some(command => command.includes('server-' + name));
async function openSaved(app, title) {
  await app.main.see(entry('src'));
  await showChat(app.main);
  await app.main.click({ css: 'button', text: title, nth: 0 }, 20_000);
}

const env = { BUILD_E2E_AGENT_PATIENCE: String(patience) };
for (const provider of ['codex', 'claude']) {
  journey(`An answer of ${provider} after quitting`, { env }, step => {
    step('is finished, and then the agent ends', async ({ app, agents }) => {
      // Naming an agent in the message would make Build choose a model first.
      await agents.script([{ when: 'A long job', steps: [{ hold: 'job' }, { say: 'The job is done.' }] }]);
      await openChat(app.main, provider);
      await send(app.main, 'A long job');
      await app.main.until(() => asked(agents, provider, 'turn').length === 1, 'the turn', 20_000);
      await app.restart(async () => {
        await sleep(patience * 3);
        assert.equal(agents.running(provider).length > 0, true, 'The agent did not finish its answer.');
        await agents.release('job');
        await nothing(app);
      });
    });
    step('continues in the same conversation', async ({ app, agents }) => {
      await openSaved(app, 'A long job');
      await app.main.see(said('The job is done.'), 20_000);
      await ask(app.main, 'And then?');
      const [first, second] = asked(agents, provider, 'turn').map(({ threadId, session }) => threadId ?? session);
      assert.equal(second, first);
    });
  });
}

journey('A dev server of an agent', { env }, step => {
  step('stays while Build is open and ends afterwards', async ({ app, main, agents, documents }) => {
    const other = await createProject(documents, 'second shop', { 'only-here.txt': 'second\n' });
    await app.bridge.call('drop', { label: 'main', paths: [other.path] });
    const { label } = await main.until(async () => (await app.windows()).find(({ label }) => label !== 'main'), 'the second window', 20_000);
    const second = app.page(label);
    await answerProjectTrust(app, other.path);
    await second.see(entry('only-here.txt'), 20_000);
    const servers = ['shop', 'docs'];
    for (const [index, provider] of ['codex', 'claude'].entries()) {
      const name = servers[index];
      await agents.script([{ when: `Start the ${name} server`, steps: [{ serve: name }, { say: `Started ${name}.` }] }]);
      await openChat(second, provider);
      await ask(second, `Start the ${name} server`, `Started ${name}.`);
    }
    const before = app.processes().length;
    await app.bridge.call('close', { label });
    // The conversations without a server end, the other two stay.
    await main.until(() => app.processes().length < before, 'the unused agents to end', 20_000);
    await sleep(patience * 3);
    assert.deepEqual(servers.map(name => server(app, name)), [true, true], 'A dev server ended while Build was open.');
    await app.restart(() => nothing(app));
  });
});

journey('Agents of an older version', {}, step => {
  step('end when Build starts', async ({ app, agents }) => {
    await openChat(app.main, 'codex');
    await ask(app.main, 'Remember this chat');
    let old;
    await app.restart(() => {
      // They did not say that they end by themselves.
      old = readdirSync(app.data, { recursive: true }).filter(name => name.endsWith('endpoint.json')).map(name => join(app.data, name));
      assert.ok(old.length);
      for (const path of old) {
        const { retires, ...endpoint } = JSON.parse(readFileSync(path, 'utf8'));
        assert.equal(retires, true);
        writeFileSync(path, JSON.stringify(endpoint));
      }
    });
    await until(() => !app.processes().some(command => old.some(path => command.includes(dirname(path)))), 'the old agents to end', 20_000);
    await openSaved(app, 'Remember this chat');
    await app.main.see(said('Finished: Remember this chat'), 20_000);
    await ask(app.main, 'Go on');
    assert.equal(new Set(asked(agents, 'codex', 'turn').map(({ threadId }) => threadId)).size, 1);
  });
});
