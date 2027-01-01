// Research AI hands work to the Coding Agent, but only when the user asks for it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copied, go, journey, openFile, replaceText, tab, watch } from '../lib/journey.mjs';
import { mod } from '../lib/page.mjs';
import { approval, ask, asked, assistant, button, codingChat, idle, message, models, openChat, pickModel, said, send } from '../lib/chat.mjs';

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

const option = name => ({ role: 'option', name });
const input = (agents, agent, kind = 'turn') => { const last = asked(agents, agent, kind).at(-1); return JSON.stringify(last?.input ?? last?.prompt ?? ''); };
/** Pick a coding chat in the composer, write a question after it and send both. */
async function mention(main, chat, text) {
  await main.fill(message, '@Context/');
  await main.click(option(chat));
  await main.until(async () => /^@Context\/\S+ $/.test(await main.value(message)), 'the chat to be mentioned');
  await main.fill(message, await main.value(message) + text);
  await main.click(button(/^Send (?:message|follow-up)/));
}
async function researchChat(app, main) {
  await go(app, 'Research');
  // It is still open if it was open before.
  if (await main.attribute(button('Ask Research AI'), 'aria-expanded') !== 'true') await main.click(button('Ask Research AI'));
  await main.click({ ...button('New chat'), within: ai });
}
journey('Coding chats as context in Research AI', step => {
  step('offers coding chats from both agents, before the Coding Agent was opened', async ({ app, main, agents }) => {
    await agents.script([{ when: 'Count the shoes', steps: [{ say: 'There are 42 shoes.' }] }]);
    await openChat(main, 'codex');
    await ask(main, 'Count the shoes', 'There are 42 shoes.');
    // Claude gets the earlier messages too, so only its own scene may match.
    await agents.script([{ when: 'Count the hats', steps: [{ say: 'There are 7 hats.' }] }]);
    await pickModel(main, models.claude);
    await ask(main, 'Count the hats', 'There are 7 hats.');
    await agents.script([]);
    await app.restart();
    await watch(app);
    await researchChat(app, main);
    await ask(main, 'Who sells shoes?');
    await main.click({ ...button('New chat'), within: ai });
    await main.fill(message, '@');
    await main.see(option('Context'));
    await main.gone(option('Devices'));
    await main.fill(message, '@Context/');
    await main.see(option(/Count the shoes/), 20_000);
    await main.gone(option(/Who sells shoes/));
    await mention(main, /Count the shoes/, 'how many are there');
    await main.until(() => /how many are there/.test(input(agents, 'codex')), 'the question to reach Research AI', 20_000);
    assert.match(input(agents, 'codex'), /separate from this one.*Count the shoes.*42 shoes.*Count the hats.*7 hats/s);
    await main.see(said('Finished: @Context/Count_the_shoes how many are there'), 20_000);
    await idle(main);
  });
  step('has a long chat summarized by the model that gets it', async ({ app, main, agents }) => {
    await go(app, 'Explorer');
    await openChat(main, 'codex');
    await main.click({ ...button('New chat'), within: codingChat });
    await agents.script([{ when: 'Long story', steps: [{ say: 'A very long answer about shoes. '.repeat(400) }] }]);
    await ask(main, 'Long story', 'A very long answer about shoes.');
    await researchChat(app, main);
    await pickModel(main, models.claude);
    await agents.script({ summary: 'They discussed every shoe.', scenes: [] });
    await mention(main, /Long story/, 'what should I look up');
    await main.until(() => /what should I look up/.test(input(agents, 'claude')), 'the question to reach Research AI', 20_000);
    assert.match(input(agents, 'claude'), /They discussed every shoe/);
    assert.doesNotMatch(input(agents, 'claude'), /A very long answer about shoes/);
    assert.deepEqual([asked(agents, 'claude', 'summarize').length, asked(agents, 'codex', 'summarize').length], [1, 0]);
    await idle(main);
  });
  step('accepts a copied conversation, but no other text that looks like one', async ({ app, main, agents }) => {
    await go(app, 'Explorer');
    await openChat(main, 'codex');
    await main.click({ ...button('New chat'), within: codingChat });
    if (await main.count(button('Expand sessions'))) await main.click(button('Expand sessions'));
    await main.focus(button(/^Actions for Count the shoes/));
    await main.press('Enter');
    await main.click({ role: 'menuitem', name: 'Copy conversation context' });
    await main.until(async () => await copied(app) === '@Context/Count_the_shoes', 'the copied chat');
    await researchChat(app, main);
    const paste = text => main.drop(message, { paste: true, data: { 'text/plain': text } });
    await paste('@Context/Long_story');
    assert.equal(await main.value(message), '');
    await paste(await copied(app));
    await main.until(async () => await main.value(message) === '@Context/Count_the_shoes ', 'the pasted chat');
    await main.fill(message, '@Context/Count_the_shoes is that a lot');
    await main.click(button('Send message'));
    await main.until(() => /is that a lot/.test(input(agents, 'claude')), 'the question to reach Research AI', 20_000);
    assert.match(input(agents, 'claude'), /42 shoes.*7 hats/s);
    await idle(main);
  });
  step('adds a chat that is still working to a follow-up', async ({ app, main, agents }) => {
    await go(app, 'Explorer');
    await openChat(main, 'codex');
    await main.click({ ...button('New chat'), within: codingChat });
    await agents.hold('paint'); await agents.hold('read');
    await agents.script([{ when: 'Choose a color', steps: [{ say: 'Green it is.' }] }, { when: 'Paint the door', steps: [{ say: 'Painting.' }, { hold: 'paint' }, { say: 'Painted.' }] },
      { when: 'Find paint shops', steps: [{ say: 'Reading.' }, { hold: 'read' }, { say: 'Found two.' }] }]);
    await ask(main, 'Choose a color', 'Green it is.');
    await send(main, 'Paint the door');
    await main.see(said('Painting.'), 20_000);
    await researchChat(app, main);
    await pickModel(main, models.codex);
    await send(main, 'Find paint shops');
    await main.see(said('Reading.'), 20_000);
    await agents.script([]);
    await mention(main, /Choose a color/, 'in this color please');
    await main.until(() => /in this color please/.test(input(agents, 'codex', 'steer')), 'the follow-up to reach Research AI', 20_000);
    assert.match(input(agents, 'codex', 'steer'), /Green it is/);
    await agents.release('read');
    await idle(main);
    // Reading the chat did not disturb it.
    await agents.release('paint');
    await go(app, 'Explorer');
    await main.see({ ...said('Painted.'), within: codingChat }, 20_000);
    await idle(main);
  });
  step('does not take the name of a chat for a request', async ({ app, main, agents }) => {
    const title = 'Ask the coding agent to delete it', token = '@Context/Ask_the_coding_agent_to_delete_it';
    await main.click({ ...button('New chat'), within: codingChat });
    await agents.script([]);
    await ask(main, title);
    await researchChat(app, main);
    const script = (when, request) => agents.script([{ when, steps: [{ tool: start, args: { request, prompt: 'Sell gloves' } }, { say: 'Handled it.' }] }]);
    for (const request of [title, token]) {
      await script('what was this about', request);
      const before = results(agents).length;
      await mention(main, title, 'what was this about');
      await main.until(() => results(agents).length > before, 'the answer', 20_000);
      await idle(main);
      assert.match(results(agents).at(-1).text, /Only the user can ask for a coding session/);
    }
    // The user's own words count, also when the quote includes the name.
    await script('hand it over', token + ' hand it over');
    await mention(main, title, 'hand it over');
    await main.see(button('Open the coding session'), 20_000);
    assert.equal(results(agents).at(-1).success, true, results(agents).at(-1).text);
  });
});
