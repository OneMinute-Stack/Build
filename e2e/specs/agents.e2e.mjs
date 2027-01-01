import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { copied, entry, expand, go, journey } from '../lib/journey.mjs';
import { approval, ask, asked, button, idle, message, models, openChat, pick, pickModel, said, send } from '../lib/chat.mjs';
import { png } from '../lib/project.mjs';

journey('Working with two agents', { git: true }, step => {
  step('changes the effort and the model, and the agent gets both', async ({ app, main, agents }) => {
    // The sessions drawer must not cover the composer on small displays.
    await app.resize(1024, 681);
    await openChat(main, 'codex');
    await pick(main, 'Reasoning effort', 'High');
    await ask(main, 'First message');
    assert.equal(asked(agents, 'codex', 'turn').at(-1).effort, 'high');
    await pickModel(main, models.mini);
    await ask(main, 'Second message');
    assert.equal(asked(agents, 'codex', 'turn').at(-1).model, 'gpt-7-codex-mini');
  });
  step('continues the same chat with the other agent, which receives the conversation', async ({ main, agents }) => {
    await pickModel(main, models.claude);
    await main.see(/Your next message will share .* with Claude/);
    await ask(main, 'Carry on from there');
    const { prompt } = asked(agents, 'claude', 'turn').at(-1);
    assert.match(prompt, /First message/);
    assert.match(prompt, /Second message/);
    await main.see(said('Finished: First message'));
  });
  step('shows the resolved Opus version and sends the original Claude alias', async ({ main, agents }) => {
    await pickModel(main, /^Opus 5\.6$/);
    await ask(main, 'Review the cart');
    assert.equal(asked(agents, 'claude', 'turn').at(-1).model, 'opus');
  });
  step('sends a request to the model named in it', async ({ main, agents }) => {
    await agents.script({ route: { decision: 'assign', jobs: [{ model: 'Sonnet 5.6', effort: 'high', role: 'agent' }] } });
    await send(main, 'Use Sonnet 5.6 in high mode to explain the cart');
    await main.until(() => asked(agents, 'claude', 'turn').at(-1)?.model === 'sonnet', 'Sonnet to be asked', 20_000);
    assert.equal(asked(agents, 'claude', 'turn').at(-1).effort, 'high');
    await idle(main);
  });
  step('stops choosing a model when the user changes their mind', async ({ main, agents }) => {
    await agents.hold('route');
    await agents.script({ routeHold: 'route', route: { decision: 'current', jobs: [] } });
    // Choosing a model is a separate question that can only read (dontAsk).
    const turns = () => asked(agents, 'claude', 'turn').filter(({ mode }) => mode !== 'dontAsk').length + asked(agents, 'codex', 'turn').length, before = turns();
    const routes = () => asked(agents, 'claude', 'route').length + asked(agents, 'codex', 'route').length, asking = routes();
    await send(main, 'Use GPT-7 Codex in high mode to rename the cart');
    await main.until(() => routes() > asking, 'the model to be chosen', 20_000);
    await main.click(button('Stop response'));
    await idle(main);
    await agents.release('route');
    assert.equal(turns(), before, 'nothing was sent');
    await agents.script([]);
  });
  step('lets one agent implement and the other test, without letting the tester write', async ({ main, agents, project }) => {
    await main.click(button('New chat'));
    await agents.script([
      { when: 'Add a coupon', steps: [{ edit: 'src/coupon.ts', to: 'export const coupon = 5;\n' }, { say: 'Added the coupon.' }] },
    ]);
    await pick(main, 'Chat mode', /^Codex → Claude/);
    const before = asked(agents, 'claude', 'turn').length;
    await send(main, 'Add a coupon');
    await main.until(() => asked(agents, 'claude', 'turn').length > before, 'Claude to test the change', 30_000);
    await idle(main);
    assert.equal(project.read('src/coupon.ts'), 'export const coupon = 5;\n');
    const tester = asked(agents, 'claude', 'turn').at(-1);
    assert.match(tester.prompt, /coupon/);
    assert.notEqual(tester.mode, 'bypassPermissions');
  });
  step('asks both agents for an independent, read-only report', async ({ main, agents }) => {
    await main.click(button('New chat'));
    await agents.script([{ when: 'Check the cart', steps: [{ say: 'The cart looks fine.' }] }]);
    const count = agent => asked(agents, agent, 'turn').length, before = [count('codex'), count('claude')];
    await pick(main, 'Chat mode', /^Test both/);
    await send(main, 'Check the cart');
    await main.until(() => count('codex') > before[0] && count('claude') > before[1], 'both agents', 30_000);
    await idle(main);
    assert.equal(asked(agents, 'codex', 'turn').at(-1).sandbox, 'readOnly');
  });
});

journey('Permissions', { git: true }, step => {
  step('plans without changing files', async ({ main, agents }) => {
    await openChat(main, 'claude');
    await pick(main, 'Chat mode', 'Plan');
    await ask(main, 'Plan the checkout');
    assert.equal(asked(agents, 'claude', 'turn').at(-1).mode, 'plan');
    await pick(main, 'Chat mode', 'Agent');
  });
  step('accepts edits without asking when told to', async ({ main, agents, project }) => {
    await agents.script([{ when: 'Edit freely', steps: [{ edit: 'src/free.ts', to: 'free\n', ask: true }, { say: 'Edited.' }] }]);
    await pick(main, 'Permissions · Ask for approval', /^Accept edits/);
    await ask(main, 'Edit freely', 'Edited.');
    assert.equal(project.read('src/free.ts'), 'free\n');
    assert.equal(asked(agents, 'claude', 'turn').at(-1).mode, 'acceptEdits');
  });
  step('asks once about edits in a conversation, but always about protected files', async ({ main, agents, project }) => {
    const edited = () => asked(agents, 'claude', 'edited').map(({ path }) => path), remembered = button('Allow for this conversation');
    await main.click(button('New chat'));
    await pickModel(main, models.claude);
    await agents.script([
      { when: 'Edit two files', steps: [{ edit: 'src/one.ts', to: '1\n', ask: true }, { edit: 'src/two.ts', to: '2\n', ask: true }, { say: 'Edited both.' }] },
      { when: 'Edit another', steps: [{ edit: 'src/three.ts', to: '3\n', ask: true }, { edit: '.git/hooks/pre-commit', to: 'exit 0\n', ask: true }, { say: 'Edited more.' }] },
    ]);
    await send(main, 'Edit two files');
    await main.see({ ...approval, text: 'one.ts' }, 20_000);
    assert.equal(asked(agents, 'claude', 'turn').at(-1).mode, 'default');
    await main.click({ ...remembered, within: approval });
    await main.see(said('Edited both.'), 20_000);
    await idle(main);
    await send(main, 'Edit another');
    await main.see({ ...approval, text: 'pre-commit' }, 20_000);
    assert.deepEqual(edited().slice(-3), ['src/one.ts', 'src/two.ts', 'src/three.ts']);
    assert.equal(await main.count({ ...remembered, within: approval }), 0);
    await main.click({ ...button('Decline'), within: approval });
    await idle(main);
    assert.equal(project.read('src/three.ts'), '3\n');
    // Another conversation starts without it.
    await main.click(button('New chat'));
    await pickModel(main, models.claude);
    await send(main, 'Edit two files');
    await main.see({ ...approval, text: 'one.ts' }, 20_000);
    await main.click({ ...button('Allow once'), within: approval });
    await main.see({ ...approval, text: 'two.ts' }, 20_000);
    await main.click({ ...button('Decline'), within: approval });
    await idle(main);
  });
  step('lets Codex remember a file outside the project for one conversation', async ({ main, agents }) => {
    await main.click(button('New chat'));
    await pickModel(main, models.codex);
    await agents.script([{ when: 'Change the notes', steps: [{ edit: '../notes.txt', to: 'a\n', ask: true }, { edit: '../notes.txt', to: 'b\n', ask: true }, { say: 'Changed.' }] }]);
    await send(main, 'Change the notes');
    await main.see(approval, 20_000);
    assert.equal(await main.count({ ...button('Allow matches in this project'), within: approval }), 0);
    await main.click({ ...button('Allow for this conversation'), within: approval });
    await main.see(said('Changed.'), 20_000);
    await idle(main);
    assert.deepEqual(asked(agents, 'codex', 'edited').slice(-2).map(({ allowed }) => allowed), [true, true]);
  });
  step('keeps Codex read-only when told to', async ({ main, agents }) => {
    await main.click(button('New chat'));
    await pickModel(main, models.codex);
    await pick(main, /^Permissions/, /^Read only/);
    await ask(main, 'Only look');
    assert.equal(asked(agents, 'codex', 'turn').at(-1).sandbox, 'readOnly');
    await pick(main, /^Permissions/, /^Ask for approval/);
  });
  step('gives full access only after a native confirmation, and revokes it', async ({ app, main, agents }) => {
    await agents.script([{ when: 'Do anything', steps: [{ run: 'rm -rf build', output: '', ask: true }, { say: 'Cleaned.' }] }]);
    await pick(main, /^Permissions/, /^Full access/);
    await app.answer('confirm', false, shown => assert.match(shown.title, /Give Codex full access/));
    await main.see(button('Permissions · Ask for approval'));
    await pick(main, /^Permissions/, /^Full access/);
    await app.answer('confirm', true);
    await main.see(button('Permissions · Full access'));
    await ask(main, 'Do anything', 'Cleaned.');
    assert.equal(asked(agents, 'codex', 'turn').at(-1).approval, 'never');
    await pick(main, /^Permissions/, /^Ask for approval/);
    await send(main, 'Do anything once more');
    await main.see(approval, 20_000);
    await main.click({ ...button('Decline'), within: approval });
    await idle(main);
    assert.equal(asked(agents, 'codex', 'ran').at(-1).allowed, false);
  });
});

journey('Giving context', { git: true, files: { 'src/cart.ts': 'export const total = 0;\n', 'README.md': '# Shop\n', 'skills/ship/SKILL.md': '---\nname: ship\ndescription: Ship it\n---\nShip carefully.\n' } }, step => {
  let server, port;
  step('attaches an image by pasting, and removes it', async ({ main, agents }) => {
    await openChat(main, 'codex');
    await main.drop(message, { paste: true, files: [{ name: 'shot.png', type: 'image/png', data: png.toString('base64') }] });
    await main.click(button(/^Remove .*\.png/));
    await main.gone(button(/^Remove /));
    await main.drop(message, { paste: true, files: [{ name: 'shot.png', type: 'image/png', data: png.toString('base64') }] });
    await main.see(button(/^Remove .*\.png/));
    await ask(main, 'Look at this');
    const { input } = asked(agents, 'codex', 'turn').at(-1);
    assert.ok(input.some(part => /image/i.test(part.type)), JSON.stringify(input).slice(0, 300));
  });
  step('shares an earlier chat', async ({ main, agents }) => {
    await main.click(button('New chat'));
    await main.fill(message, '@Context/');
    await main.click({ role: 'option', name: /Look at this/ });
    await main.until(async () => /@Context\/Look_at_this/.test(await main.value(message)), 'the chat to be mentioned');
    await main.fill(message, (await main.value(message)) + ' go on');
    await main.click(button('Send message'));
    await main.until(() => /separate from this one.*Finished: Look at this/.test(JSON.stringify(asked(agents, 'codex', 'turn').at(-1).input)), 'the earlier chat to reach the agent', 20_000);
    await idle(main);
  });
  step('summarizes a long earlier chat instead of sending all of it', async ({ main, agents }) => {
    const paragraph = 'A very long answer about shoes. '.repeat(20);
    await agents.script([{ when: 'Long story', steps: [{ say: (paragraph + '\n\n').repeat(20) }] }]);
    await main.click(button('New chat'));
    await ask(main, 'Long story', 'A very long answer about shoes.');
    // The follow-up includes the original title. Do not match the long reply
    // again when the new chat asks about the summary.
    await agents.script({ summary: 'They discussed every shoe.', scenes: [{ when: 'what next', steps: [{ say: 'Next steps.' }] }] });
    await main.click(button('New chat'));
    await main.fill(message, '@Context/Long');
    await main.click({ role: 'option', name: /Long story/ });
    await main.until(async () => /@Context\/Long_story/.test(await main.value(message)), 'the chat to be mentioned');
    await main.fill(message, (await main.value(message)) + ' what next');
    await main.click(button('Send message'));
    await main.until(() => /They discussed every shoe/.test(JSON.stringify(asked(agents, 'codex', 'turn').at(-1).input)), 'the summary to reach the agent', 20_000);
    assert.doesNotMatch(JSON.stringify(asked(agents, 'codex', 'turn').at(-1).input), /A very long answer about shoes/);
    await main.see(said('Next steps.'), 20_000);
    await idle(main);
  });
  step('drags a file from the Explorer into the chat', async ({ main, agents }) => {
    await main.click(button('New chat'));
    const from = await main.box(entry('README.md')), to = await main.box(message);
    await main.drag(entry('README.md'), [to.x + to.width / 2 - from.x - from.width / 2, to.y + to.height / 2 - from.y - from.height / 2], 12);
    await main.see(button('Remove README.md'));
    await ask(main, 'Read it');
    assert.match(JSON.stringify(asked(agents, 'codex', 'turn').at(-1).input), /README\.md/);
  });
  step('lets each agent use the preview browser, and shows it to the user', async ({ app, main, agents, project }) => {
    const cookies = [];
    server = createServer((request, response) => cookies.push(request.headers.cookie) && response.setHeader('content-type', 'text/html').end('<title>Shop preview</title><button onclick="document.title=\'Sold\';this.textContent=\'Sold\'">Buy</button><input aria-label="Name">'));
    port = await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    server.unref();
    // The user is signed in to the same address. No agent may ever see that.
    const visit = () => app.invoke('browser_action', { id: 'user', action: 'navigate', url: `http://localhost:${port}/`, citation: null });
    const user = app.page('browser-main--user');
    await visit();
    await main.until(() => user.eval('document.title === "Shop preview" && !!(document.cookie = "user=ada; max-age=86400")'), 'the page of the user', 20_000);
    await visit();
    await main.until(() => cookies.includes('user=ada'), 'the sign-in of the user');
    await app.invoke('browser_action', { id: 'user', action: 'close', url: null, citation: null });
    cookies.length = 0;
    for (const [agent, model] of [['codex', models.codex], ['claude', models.claude]]) {
      await main.click(button('New chat'));
      await pickModel(main, model);
      await agents.hold('preview');
      await agents.script([{ when: 'Try the page', steps: [
        { tool: 'build_browser', args: { action: 'open', url: `http://localhost:${port}/` } },
        { tool: 'build_browser', args: { action: 'click', target: 'button' } },
        { tool: 'build_browser', args: { action: 'wait', value: 'Sold' } },
        { tool: 'build_browser', args: { action: 'fill', target: 'input', value: 'Ada' } },
        { tool: 'build_browser', args: { action: 'screenshot' } },
        { tool: 'build_browser', args: { action: 'open', url: 'https://example.com/' } },
        { hold: 'preview' }, { say: 'It works.' }] }]);
      const before = asked(agents, agent, 'tool').length;
      await send(main, 'Try the page');
      await app.answer('confirm', true, shown => assert.match(shown.title + shown.message, /browser|test/i));
      await main.until(() => asked(agents, agent, 'tool').length === before + 6, `${agent} to use the browser`, 60_000);
      const results = asked(agents, agent, 'tool').slice(before);
      assert.deepEqual(results.map(({ success }) => success), [true, true, true, true, true, false], JSON.stringify(results).slice(0, 2500));
      assert.match(results[0].text, /Buy/);
      assert.ok(results[4].images[0] > 500, 'a real screenshot');
      await agents.release('preview');
      await main.see(said('It works.'), 20_000);
      await idle(main);
    }
    assert.ok(cookies.length >= 2 && cookies.every(cookie => cookie === undefined), 'An agent received the sign-in of the user.');
    server.close();
  });
  step('lets the user take over the page of an agent and keep it', async ({ app, main, agents }) => {
    const shop = createServer((request, response) => response.setHeader('content-type', 'text/html').end('<title>Shop checkout</title><input aria-label="Name">'));
    const address = await new Promise(resolve => shop.listen(0, '127.0.0.1', () => resolve(`http://localhost:${shop.address().port}/`)));
    shop.unref();
    await main.click(button('New chat'));
    await pickModel(main, models.claude);
    await agents.hold('takeover');
    await agents.script([{ when: 'Check the form', steps: [
      { tool: 'build_browser', args: { action: 'open', url: address } },
      { tool: 'build_browser', args: { action: 'fill', target: 'input', value: 'Ada' } },
      { hold: 'takeover' }, { tool: 'build_browser', args: { action: 'fill', target: 'input', value: 'Bob' } }, { say: 'Stopped.' }] }]);
    const before = asked(agents, 'claude', 'tool').length;
    await send(main, 'Check the form');
    await app.answer('confirm', true);
    await main.until(() => asked(agents, 'claude', 'tool').length === before + 2, 'the agent to fill the form', 30_000);
    // Build shows the page by itself.
    await main.see('AI Agent is controlling this page');
    await main.click(button('Take over'));
    await main.see('You’re in control. Agent access to this tab has ended.');
    await main.gone('AI Agent is controlling this page');
    await agents.release('takeover');
    await main.until(() => asked(agents, 'claude', 'tool').length === before + 3, 'the agent to be refused', 30_000);
    assert.equal(asked(agents, 'claude', 'tool').at(-1).success, false);
    await main.see(said('Stopped.'), 20_000);
    await idle(main);
    // The page outlives the turn, with what was typed.
    const view = (await app.webviews()).find(({ url }) => url === address);
    assert.ok(view, 'the page stays open');
    assert.equal(await app.page(view.label).eval('document.querySelector("input").value'), 'Ada');
    shop.close();
  });
  step('deletes a conversation after asking', async ({ app, main }) => {
    const actions = button(/^Actions for Read it/);
    const openActions = async () => {
      await main.focus(actions);
      await main.press('Enter');
    };
    await main.click(button('New chat'));
    if (await main.count(button('Expand sessions'))) await main.click(button('Expand sessions'));
    await openActions();
    await main.click({ role: 'menuitem', name: 'Delete conversation' });
    await main.click(button('Cancel'));
    await openActions();
    await main.click({ role: 'menuitem', name: 'Copy conversation context' });
    await main.until(async () => /Read_it|Read it/.test(await copied(app) ?? ''), 'the copied chat');
    await openActions();
    await main.click({ role: 'menuitem', name: 'Delete conversation' });
    await main.click(button('Delete conversation'));
    await main.gone(actions);
  });
});

const skills = { 'Review.md': 'Build’s own review skill.\n', 'Deploy.md': 'Deploy on Mondays only.\n' };
journey('Skills shipped with Build', { git: true, services: { skills }, files: { 'README.md': '# Shop\n', '.oneminute/skills/Review.md': 'My own review skill.\n' } }, step => {
  step('adds them to a project without replacing the user’s own', async ({ main, project }) => {
    await main.until(() => project.has('.oneminute/skills/Deploy.md'), 'the new skill', 20_000);
    assert.equal(project.read('.oneminute/skills/Deploy.md'), skills['Deploy.md']);
    assert.equal(project.read('.oneminute/skills/Review.md'), 'My own review skill.\n');
  });
  step('gives a mentioned skill to the agent', async ({ main, agents }) => {
    await openChat(main, 'codex');
    await main.fill(message, '@Skills/Dep');
    await main.click({ role: 'option', name: /Deploy/ });
    await main.until(async () => /@Skills\/Deploy/.test(await main.value(message)), 'the skill to be mentioned');
    await main.fill(message, (await main.value(message)) + ' now');
    await main.click(button('Send message'));
    await main.until(() => /Deploy on Mondays only/.test(JSON.stringify(asked(agents, 'codex', 'turn').at(-1)?.input ?? '')), 'the skill to reach the agent', 20_000);
    await idle(main);
  });
});
