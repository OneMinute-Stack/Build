import assert from 'node:assert/strict';
import { copied, entry, journey, tab } from '../lib/journey.mjs';
import { approval, ask, asked, button, idle, message, openChat, said, send } from '../lib/chat.mjs';
import { mod } from '../lib/page.mjs';

for (const provider of ['codex', 'claude']) {
  const name = provider === 'codex' ? 'Codex' : 'Claude';
  journey(`${name} chat`, { git: true }, step => {
    const last = ({ agents }, kind) => asked(agents, provider, kind).at(-1);
    step('answers a question', async world => {
      const { main, agents } = world;
      await agents.script([{ when: 'What is this', steps: [{ think: 'Looking around' }, { run: 'ls', output: 'README.md' }, { say: 'This is a **small shop**.' }] }]);
      await openChat(main, provider);
      await send(main, 'What is this project?');
      await main.see(said('This is a small shop.'), 20_000);
      await idle(main);
      assert.match(JSON.stringify(last(world, 'turn')), /What is this project\?/);
    });
    step('asks before running a command and respects each answer', async world => {
      const { main, agents } = world;
      await agents.script([{ when: 'Run the tests', steps: [{ run: 'npm test', output: '3 passed', ask: true }, { say: 'Tests ran.' }] }]);
      await send(main, 'Run the tests');
      await main.see({ ...approval, text: 'npm test' }, 20_000);
      await main.click({ ...button('Decline'), within: approval });
      await main.see(said('Tests ran.'), 20_000);
      await idle(main);
      assert.equal(last(world, 'ran').allowed, false);
      await send(main, 'Run the tests again');
      await main.click({ ...button('Allow matches in this project'), within: approval });
      await idle(main);
      assert.equal(last(world, 'ran').allowed, true);
      // The same command is not asked again.
      await send(main, 'Run the tests a third time');
      await main.until(() => agents.requests().filter(entry => entry.kind === 'ran' && entry.command === 'npm test').length === 3, 'the third run', 20_000);
      await idle(main);
      assert.equal(last(world, 'ran').allowed, true);
      // Nor with other arguments. A command that does more is a new question.
      await agents.script([{ when: 'Run one test', steps: [{ run: 'npm test -- cart 2>&1 | tail -5', output: '1 passed', ask: true }, { run: 'npm test && rm -rf src', ask: true }, { say: 'Ran one test.' }] }]);
      await send(main, 'Run one test');
      await main.see({ ...approval, text: 'npm test && rm -rf src' }, 20_000);
      assert.equal(last(world, 'ran').allowed, true);
      await main.click({ ...button('Decline'), within: approval });
      await idle(main);
      assert.equal(last(world, 'ran').allowed, false);
    });
    step('changes files, which appear in the editor and the review', async world => {
      const { main, agents, project } = world;
      await agents.script([{ when: 'Add a discount', steps: [{ edit: 'src/discount.ts', to: 'export const discount = 0.1;\n' }, { edit: 'src/cart.ts', to: 'export const total = () => 0;\n' }, { say: 'Added a discount.' }] }]);
      await send(main, 'Add a discount');
      await main.see(said('Added a discount.'), 20_000);
      await idle(main);
      assert.equal(project.read('src/discount.ts'), 'export const discount = 0.1;\n');
      await main.click({ ...button('Review changes'), nth: -1 });
      await main.see({ role: 'button', name: /discount\.ts/ });
      await main.click(button('Back to chat'));
    });
    step('answers a question from the agent', async world => {
      const { main, agents } = world;
      await agents.script([{ when: 'Pick a colour', steps: [{ question: 'Which colour?', options: ['Red', 'Blue'] }] }]);
      await send(main, 'Pick a colour');
      await main.click({ role: 'radio', name: 'Blue', within: approval });
      await main.click({ ...button('Send answer'), within: approval });
      await main.see(said('You chose Blue.'), 20_000);
      await idle(main);
    });
    step('accepts a follow-up while working, and stops when asked', async world => {
      const { main, agents } = world;
      await agents.script([{ when: 'Start slowly', steps: [{ say: 'Working on it.' }, { hold: 'slow' }, { say: 'First part done.' }] }, { when: 'Also do this', steps: [{ say: 'Second part done.' }] },
        { when: 'Never finish', steps: [{ say: 'Still going.' }, { hold: 'never' }, { say: 'This must not appear.' }] }]);
      await send(main, 'Start slowly');
      await main.see(said('Working on it.'), 20_000);
      await send(main, 'Also do this');
      await main.until(() => last(world, 'steer'), 'the follow-up');
      await agents.release('slow');
      await main.see(said('Second part done.'), 20_000);
      await idle(main);
      await send(main, 'Never finish');
      await main.see(said('Still going.'), 20_000);
      await main.click(button('Stop response'));
      await idle(main);
      await agents.release('never');
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await main.count(said('This must not appear.')), 0);
    });
    step('reports a failure and recovers', async world => {
      const { main, agents } = world;
      await agents.script([{ when: 'Break please', steps: [{ fail: 'The model is overloaded' }] }]);
      await send(main, 'Break please');
      await main.see({ css: '.agent-error', text: 'The model is overloaded' }, 20_000);
      await main.click(button('Dismiss agent error'));
      await send(main, 'Hello again');
      await main.see(said('Finished: Hello again'), 20_000);
      await idle(main);
    });
    step('copies a message, shows its tokens and branches from it', async world => {
      const { app, main } = world;
      await main.hover({ css: '.agent-transcript-rows > :last-child' });
      await main.click({ ...button('Copy message'), nth: -1 });
      await main.until(async () => /Hello again/.test(await copied(app)), 'the copied message');
      await main.click({ ...button('Message actions'), nth: -1 });
      await main.click({ role: 'menuitem', name: 'View token usage' });
      const usage = { role: 'dialog', name: 'Token usage' };
      const total = await main.text({ css: 'dd', within: usage, nth: -1 });
      assert.equal(total.replace(/[,\s.]/g, ''), provider === 'codex' ? '1540' : '1410');
      await main.press('Escape');
      await main.gone({ role: 'dialog' });
      await main.click({ ...button('Message actions'), nth: -1 });
      await main.click({ role: 'menuitem', name: 'Branch in new chat' });
      await idle(main);
      await send(main, 'Only in the branch');
      await main.see(said('Finished: Only in the branch'), 20_000);
      await idle(main);
    });
    step('keeps conversations after a restart', async world => {
      const { app } = world;
      await app.restart();
      const { main } = app;
      await main.see(entry('src'));
      if (!await main.count(message)) await main.press('k', mod);
      await main.see(message);
      await main.see({ css: 'button', text: 'What is this project?' }, 20_000);
      await main.click({ css: 'button', text: 'What is this project?', nth: 0 });
      // Long conversations load their earlier messages when scrolling up.
      await main.until(async () => { await main.eval(`document.querySelector('.agent-transcript').scrollTop = 0`); return main.count(said('This is a small shop.')); }, 'the first messages', 20_000);
    });
  });
}

journey('Stopping early', { git: true }, step => {
  step('takes a message back while the agent is still starting', async ({ main, agents }) => {
    await openChat(main, 'codex');
    await agents.hold('start');
    await agents.script({ startHold: 'start' });
    await send(main, 'Never mind');
    await main.click(button('Stop response'));
    await main.see(said('Stopped'));
    await agents.release('start');
    await agents.script([]);
    await ask(main, 'Now for real');
    assert.deepEqual(asked(agents, 'codex', 'turn').map(({ input }) => /Never mind/.test(JSON.stringify(input))), [false], 'the first message never reached the agent');
  });
});
