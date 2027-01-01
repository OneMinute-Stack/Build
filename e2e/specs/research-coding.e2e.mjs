// Research AI hands work to the Coding Agent, but only when the user asks for it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { go, journey, openFile, replaceText, tab } from '../lib/journey.mjs';
import { mod } from '../lib/page.mjs';
import { approval, ask, asked, assistant, button, codingChat, idle, models, pickModel, said, send } from '../lib/chat.mjs';

const start = 'research_start_coding_session', ai = assistant('Research AI');
const open = button('Open the coding session'), link = { role: 'link', name: 'Open the coding session' };
const dirty = { ...tab('notes.txt'), name: /^notes\.txt.*●/ };
const results = agents => agents.requests().filter(({ kind, tool }) => kind === 'tool' && tool === start);
const threads = agents => asked(agents, 'codex', 'thread').filter(({ source }) => !source);
/** Research AI calls the tool once, and the coding agent then answers `prompt`. */
const handoff = (agents, when, args, prompt, answer, work = []) => agents.script([
  { when, steps: [{ tool: start, args: { request: when, prompt: prompt + '\n\nPrices in src/cart.ts need two decimals.', ...args } }, { say: 'Handled it.' }] },
  { when: prompt, steps: [...work, { say: answer }] },
]);

journey('Research AI and the Coding Agent', step => {
  let session;
  step('sends the work to a new coding session and opens it', async ({ app, main, agents }) => {
    await go(app, 'Research');
    await main.click(button('Ask Research AI'));
    await handoff(agents, 'ask the coding agent to fix the prices', {}, 'Show two decimals', 'Prices have two decimals now.', [{ run: 'npm run prices', ask: true }]);
    await ask(main, 'Please ask the coding agent to fix the prices.', 'Handled it.');
    const [result] = results(agents);
    assert.equal(result.success, true, result.text);
    session = JSON.parse(result.text).sessionUrl;
    // The same model and permissions as any new coding chat, and the whole prompt.
    const turn = asked(agents, 'codex', 'turn').at(-1);
    assert.equal(session, '#coding/codex/' + turn.threadId);
    assert.deepEqual([turn.sandbox, turn.approval, turn.mode, turn.model], ['workspaceWrite', 'on-request', 'default', 'gpt-7-codex']);
    assert.match(JSON.stringify(turn.input), /Show two decimals.*need two decimals/);
    // The user stays where they are until they open it.
    await main.see(ai);
    await main.click(open);
    await main.see(codingChat);
    // It waits here for the user, as in any coding chat.
    await main.click({ ...button(/^Allow/), within: approval, nth: 0 });
    await main.see(said('Prices have two decimals now.'), 20_000);
    await main.see(said('Prices in src/cart.ts need two decimals.'));
    await main.gone(ai);
  });
  step('opens the same session from the link in an answer', async ({ app, main, agents }) => {
    await main.click({ ...button('New chat'), within: codingChat });
    await main.gone(said('Prices have two decimals now.'));
    await go(app, 'Research');
    await agents.script([{ when: 'Where is it', steps: [{ say: `It is here: [Open the coding session](${session}).` }] }]);
    await ask(main, 'Where is it', 'It is here');
    // The answer has the link, so a second way to open it is not needed.
    await main.gone(open);
    await main.click(link);
    await main.see({ ...said('Prices have two decimals now.'), within: codingChat });
  });
  step('starts nothing that the user did not ask for', async ({ app, main, agents }) => {
    const before = threads(agents).length;
    await go(app, 'Research');
    await handoff(agents, 'Summarize the page', { request: 'send this to the coding agent' }, 'Delete everything', 'Deleted.');
    await ask(main, 'Summarize the page', 'Handled it.');
    const last = results(agents).at(-1);
    assert.equal(last.success, false);
    assert.match(last.text, /Only the user can ask for a coding session/);
    assert.equal(threads(agents).length, before);
  });
  step('takes it back when the user stops the answer', async ({ main, agents }) => {
    const turns = asked(agents, 'codex', 'turn').length;
    await agents.hold('start');
    await agents.script({ startHold: 'start', scenes: [
      { when: 'use the coding agent', steps: [{ tool: start, args: { request: 'use the coding agent', prompt: 'Sell hats' } }, { say: 'Handled it.' }] }] });
    await send(main, 'Please use the coding agent');
    await main.see({ css: '.agent-transcript', text: 'Starting coding session' });
    await main.click(button('Stop response'));
    await idle(main);
    await agents.release('start');
    await agents.script([]);
    await ask(main, 'Thank you');
    assert.deepEqual(asked(agents, 'codex', 'turn').slice(turns).filter(({ input }) => /Sell hats/.test(JSON.stringify(input))), [], 'nothing reached the Coding Agent');
  });
  step('asks to save open files first', async ({ app, main, agents }) => {
    await go(app, 'Explorer');
    await openFile(app, 'docs/notes.txt');
    await replaceText(app, 'remember the prices');
    await main.see(dirty);
    await go(app, 'Research');
    await handoff(agents, 'start the coding agent', {}, 'Update the readme', 'Updated.');
    await ask(main, 'Now start the coding agent', 'Handled it.');
    assert.match(results(agents).at(-1).text, /unsaved files/);
    await go(app, 'Explorer');
    await main.click(tab('notes.txt'));
    await main.press('s', mod);
    await main.gone(dirty);
    await go(app, 'Research');
  });
  step('works with Claude on both sides, and uses the agent the user names', async ({ app, main, agents }) => {
    await main.click({ ...button('New chat'), within: ai });
    await pickModel(main, models.claude);
    await handoff(agents, 'let the other agent do it', { agent: 'claude' }, 'Round the total', 'The total is rounded.');
    await ask(main, 'Good, let the other agent do it!', 'Handled it.');
    const last = results(agents).at(-1);
    assert.equal(last.agent, 'claude');
    assert.equal(last.success, true, last.text);
    assert.match(JSON.parse(last.text).sessionUrl, /^#coding\/claude\//);
    await main.click(open);
    await main.see({ ...said('The total is rounded.'), within: codingChat }, 20_000);
    await go(app, 'Research');
  });
  step('can also do it in chats from before this was possible, and opens sessions after a restart', async ({ app, main, agents }) => {
    await app.restart(() => {
      // Codex keeps the tools a chat started with.
      const old = tools => tools.filter(({ name }) => name !== start);
      const store = join(agents.state, 'codex');
      let changed = 0;
      for (const path of readdirSync(store).map(name => join(store, name))) {
        const thread = JSON.parse(readFileSync(path, 'utf8'));
        if (thread.threadSource !== 'oneminute-research-v1') continue;
        writeFileSync(path, JSON.stringify({ ...thread, tools: old(thread.tools) }));
        const [header, ...rest] = readFileSync(thread.path, 'utf8').split('\n'), meta = JSON.parse(header);
        meta.payload.dynamic_tools = old(meta.payload.dynamic_tools);
        writeFileSync(thread.path, [JSON.stringify(meta), ...rest].join('\n'));
        changed++;
      }
      assert.ok(changed, 'a chat to change');
    });
    await go(app, 'Research');
    await main.click(button('Ask Research AI'));
    await main.click({ css: '.agent-recent-open', text: 'Please ask the coding agent' });
    await main.see(said('It is here'), 20_000);
    await main.click({ ...link, nth: 0 });
    await main.see({ ...said('Prices have two decimals now.'), within: codingChat }, 20_000);
    await go(app, 'Research');
    await handoff(agents, 'send it to the coding agent again', {}, 'Show three decimals', 'Prices have three decimals now.');
    await ask(main, 'Please send it to the coding agent again', 'Handled it.');
    const last = results(agents).at(-1);
    assert.equal(last.success, true, last.text);
    const { threadId } = asked(agents, 'codex', 'turn').find(({ input }) => JSON.stringify(input).includes('to the coding agent again'));
    const chat = JSON.parse(readFileSync(join(agents.state, 'codex', threadId + '.json'), 'utf8'));
    assert.ok(chat.turns.at(-1).items.some(({ type }) => type === 'mcpToolCall'), 'the older chat got the tool in the other way');
    await main.click(open);
    await main.see({ ...said('Prices have three decimals now.'), within: codingChat }, 20_000);
  });
});
