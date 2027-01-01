import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { go, journey } from '../lib/journey.mjs';
import { shop } from '../lib/project.mjs';
import { ask, asked, assistant, button, codingChat, idle, message, models, pickModel, said, send, staysResponsive } from '../lib/chat.mjs';
import { mod } from '../lib/page.mjs';

const paper = { role: 'textbox', name: 'Research document' };
const boards = project => join(project.path, '.oneminute', 'research');
const saved = project => readdirSync(boards(project)).filter(name => name.endsWith('.json') && !name.startsWith('.')).map(name => JSON.parse(readFileSync(join(boards(project), name), 'utf8')));
const board = (project, name) => saved(project).find(item => item.name === name);

const results = agents => asked(agents, 'codex', 'tool').concat(asked(agents, 'claude', 'tool'));
async function createBoard(main, project, name) {
  await main.click(button('Show Research sidebar'));
  await main.click(button('New board'));
  await main.fill({ role: 'textbox', name: 'Board name' }, name);
  await main.click(button('Create'));
  await main.see({ role: 'tab', name: new RegExp('^' + name) });
  await main.until(() => board(project, name), 'the new board', 15_000);
}

// Projects from earlier versions still have templates.
const template = JSON.stringify({ version: 1, id: 'old-template', name: 'Market research', kind: 'template', nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });

// Captions that were saved earlier are read again without YouTube.
const video = 'dQw4w9WgXcQ';
const captions = JSON.stringify({ version: 1, videoId: video, title: 'Shoe review', language: 'en', generated: true, savedAt: 1, segments: [{ text: 'These shoes run small.', start: 12.5, duration: 3 }, { text: 'Buy one size up.', start: 15.5, duration: 2 }] });

journey('Research', { network: ['youtube.com'], files: { ...shop, '.oneminute/research/templates/market-research.json': template, [`.oneminute/research/transcripts/${video}-en.json`]: captions } }, step => {
  step('writes a document and saves it in the project', async ({ app, main, project }) => {
    await go(app, 'Research');
    await main.click(paper);
    await main.choose({ role: 'combobox', name: 'Text style' }, 'Heading 1');
    await main.type('Competitors');
    await main.press('Enter');
    await main.type('Two shops sell the same shoes.');
    await main.see({ css: '.tiptap h1', text: 'Competitors' });
    await main.until(() => JSON.stringify(board(project, 'Default') ?? {}).includes('Two shops sell the same shoes.'), 'the document to be saved', 15_000);
  });
  step('draws on the canvas', async ({ main, project }) => {
    await main.click(button('Canvas'));
    await main.click({ css: 'input[type=radio][aria-label^="Rectangle"], [title^="Rectangle"] input', hidden: false, nth: 0 }).catch(() => main.press('r', undefined));
    await main.drag({ css: 'canvas.interactive' }, [160, 90]);
    await main.until(() => /"type":\s*"rectangle"/.test(JSON.stringify(board(project, 'Default') ?? {})), 'the drawing to be saved', 15_000);
    await main.click(button('Both'));
  });
  step('creates, renames and deletes boards', async ({ main, project }) => {
    await main.click(button('Show Research sidebar'));
    await main.click(button('New board'));
    await main.fill({ role: 'textbox', name: 'Board name' }, 'Pricing');
    await main.click(button('Create'));
    await main.see({ role: 'tab', name: /^Pricing/ });
    await main.click(button('Show Research sidebar'));
    const action = async name => { await main.click(button('Board actions')); await main.click(button(name)); };
    await action('Rename board');
    await main.fill({ role: 'textbox', name: 'Board name' }, 'Prices');
    await main.click({ ...button('Rename'), within: { role: 'dialog' } });
    await main.until(() => board(project, 'Prices'), 'the renamed board', 15_000);
    await action('Delete board');
    await main.click({ ...button('Delete'), within: { role: 'dialog' } });
    await main.until(() => !board(project, 'Prices'), 'the board to be deleted', 15_000);
    await main.gone({ role: 'dialog' });
  });
  step('opens Research AI with the chat shortcut, and the Coding Agent in the Explorer', async ({ app, main }) => {
    const ai = assistant('Research AI');
    await main.press('k', mod);
    await main.see(ai);
    assert.equal(await main.count(codingChat), 0);
    await main.press('k', mod);
    await main.gone(ai);
    // Research AI needs a board, so a closed one opens again.
    await main.click(button('Close Default'));
    await main.gone(paper);
    await main.press('k', mod);
    await main.see(ai);
    await main.see(paper);
    await go(app, 'Settings');
    await main.press('k', mod);
    await main.see(ai);
    await main.press('k', mod);
    await main.gone(ai);
    await go(app, 'Explorer');
    await main.press('k', mod);
    await main.see(codingChat);
    assert.equal(await main.count(ai), 0);
    await main.press('k', mod);
    await main.gone(codingChat);
    await go(app, 'Research');
  });
  step('lets Research AI edit a board, save evidence and find it again', async ({ app, main, agents, project }) => {
    await main.click(button('Ask Research AI'));
    await main.see(message);
    const { id } = board(project, 'Default');
    const evidence = { query: 'shoe prices', limitations: 'One shop only.', sources: [{ url: 'https://example.com/shoes', title: 'Shoes', findings: 'Shoes cost 20.', passage: null }] };
    await agents.script([{ when: 'Add the prices', steps: [
      { tool: 'research_list_artifacts' }, { tool: 'research_read_artifact', args: { boardId: id, artifact: 'document' } },
      { tool: 'research_save_evidence', args: evidence }, { tool: 'research_find_evidence', args: { query: 'shoe prices' } },
      { tool: 'research_read_project_file', args: { path: 'package.json' } }, { tool: 'research_read_project_file', args: { path: '../../etc/passwd' } },
      { tool: 'research_list_artifacts', args: { templatesOnly: true } }, { say: 'Read everything.' }] }]);
    await ask(main, 'Add the prices', 'Read everything.');
    const results = asked(agents, 'codex', 'tool').concat(asked(agents, 'claude', 'tool'));
    assert.deepEqual(results.map(({ success }) => success), [true, true, true, true, true, false, true], JSON.stringify(results).slice(0, 2500));
    assert.match(results[1].text, /Two shops sell the same shoes/);
    assert.match(results[3].text, /Shoes cost 20/);
    assert.match(results[6].text, /Market research/i, 'templates from earlier versions');
    const { revision } = JSON.parse(results[1].text);
    await agents.script([{ when: 'Write it down', steps: [{ tool: 'research_edit_document', args: { boardId: id, revision, index: 0, deleteCount: 0, blocks: [{ type: 'paragraph', text: 'Shoes cost 20 everywhere.' }] } }, { say: 'Written.' }] }]);
    await ask(main, 'Write it down', 'Written.');
    assert.equal(asked(agents, 'codex', 'tool').concat(asked(agents, 'claude', 'tool')).at(-1).success, true, JSON.stringify(asked(agents, 'codex', 'tool').at(-1)));
    await main.see({ css: '.tiptap p', text: 'Shoes cost 20 everywhere.' });
    await main.until(() => JSON.stringify(board(project, 'Default')).includes('Shoes cost 20 everywhere.'), 'the AI’s text to be saved', 15_000);
  });
  step('reads video captions, and explains when it cannot', async ({ main, agents }) => {
    await agents.script([{ when: 'Watch the video', steps: [
      { tool: 'research_youtube_transcript', args: { url: 'https://www.youtube.com/watch?v=' + video, query: 'size' } },
      { tool: 'research_youtube_transcript', args: { url: 'https://youtu.be/aaaaaaaaaaa' } },
      { tool: 'research_youtube_transcript', args: { url: 'https://example.com/watch?v=' + video } }, { say: 'Watched.' }] }]);
    await ask(main, 'Watch the video', 'Watched.');
    const [saved, blocked, wrong] = asked(agents, 'codex', 'tool').concat(asked(agents, 'claude', 'tool')).slice(-3);
    assert.equal(saved.success, true, saved.text);
    assert.match(saved.text, /Buy one size up/);
    assert.doesNotMatch(saved.text, /run small/);
    assert.equal(blocked.success, false);
    assert.match(blocked.text, /Could not retrieve YouTube captions/);
    assert.equal(wrong.success, false);
  });
  step('stays responsive while long answers arrive', ({ main, agents }) => staysResponsive(main, agents));
  step('refuses pictures from the user’s own network', async ({ main, agents, project }) => {
    const { id } = board(project, 'Default');
    await agents.script([{ when: 'Open the canvas', steps: [{ tool: 'research_read_artifact', args: { boardId: id, artifact: 'canvas' } }, { say: 'Opened.' }] }]);
    await ask(main, 'Open the canvas', 'Opened.');
    const { revision } = JSON.parse(results(agents).at(-1).text);
    await agents.script([{ when: 'Add the picture', steps: [{ tool: 'research_import_image', args: { boardId: id, revision, id: 'spy', url: 'https://192.168.0.1/camera.png', sourceUrl: 'https://192.168.0.1/', x: 0, y: 0, width: 100 } }, { say: 'Tried.' }] }]);
    await ask(main, 'Add the picture', 'Tried.');
    assert.match(results(agents).at(-1).text, /require a public internet address/);
  });
  step('keeps one chat for every board, also while it is answering', async ({ main, agents, project }) => {
    const active = () => JSON.parse(results(agents).at(-1).text).activeBoardId;
    const look = (when, more = []) => ({ when, steps: [...more, { tool: 'research_list_artifacts' }, { say: 'Looked around.' }] });
    await agents.hold('boards');
    await agents.script([look('Compare the boards', [{ hold: 'boards' }])]);
    await send(main, 'Compare the boards');
    await main.see(button('Stop response'));
    await createBoard(main, project, 'Ideas');
    await main.see(said('Compare the boards'));
    await main.see(said('Opened.'));
    await main.see(button('Stop response'));
    await main.fill(message, 'Not finished yet');
    await main.click({ role: 'tab', name: /^Default/ });
    await main.see(said('Compare the boards'));
    assert.equal(await main.value(message), 'Not finished yet');
    await main.click({ role: 'tab', name: /^Ideas/ });
    await agents.release('boards');
    await main.see(said('Looked around.'), 20_000);
    await idle(main);
    assert.equal(await main.value(message), 'Not finished yet');
    // It was asked on the other board, so that one is still meant.
    assert.equal(active(), board(project, 'Default').id);

    // The next message is about the board that is open now.
    await agents.script([look('What is on this board')]);
    await ask(main, 'What is on this board', 'Looked around.');
    const { id } = board(project, 'Ideas');
    assert.equal(active(), id);
    await agents.script([{ when: 'Read the board', steps: [{ tool: 'research_read_artifact', args: { boardId: id, artifact: 'document' } }, { say: 'Read it.' }] }]);
    await ask(main, 'Read the board', 'Read it.');
    const { revision } = JSON.parse(results(agents).at(-1).text);
    await main.click({ role: 'tab', name: /^Default/ });
    await agents.script([{ when: 'Note the idea', steps: [{ tool: 'research_edit_document', args: { boardId: id, revision, index: 0, deleteCount: 0, blocks: [{ type: 'paragraph', text: 'Sell socks too.' }] } }, { say: 'Noted.' }] }]);
    await ask(main, 'Note the idea', 'Noted.');
    await main.until(() => JSON.stringify(board(project, 'Ideas')).includes('Sell socks too.'), 'the edit of a board that is not in front', 15_000);
    await main.click({ role: 'tab', name: /^Ideas/ });
    await main.see({ css: '.tiptap p', text: 'Sell socks too.' });
    await main.see(said('Noted.'));
  });
  step('keeps the chat when a board is deleted', async ({ main, agents, project }) => {
    await agents.hold('deleted');
    await agents.script([{ when: 'Look once more', steps: [{ hold: 'deleted' }, { tool: 'research_list_artifacts' }, { say: 'Still here.' }] }]);
    await send(main, 'Look once more');
    await main.see(button('Stop response'));
    await main.click(button('Show Research sidebar'));
    await main.click(button('Board actions'));
    await main.click(button('Delete board'));
    await main.see({ role: 'dialog', text: 'Your Research AI conversations are kept.' });
    await main.click({ ...button('Delete'), within: { role: 'dialog', text: 'Delete board' } });
    await main.until(() => !board(project, 'Ideas'), 'the board to be deleted', 15_000);
    await agents.release('deleted');
    await main.see(said('Still here.'), 20_000);
    await idle(main);
    await main.see(said('Noted.'));
    const last = results(agents).at(-1);
    assert.equal(last.success, true, last.text);
    assert.equal(JSON.parse(last.text).activeBoardId, board(project, 'Default').id);
    const threads = new Set(asked(agents, 'codex', 'thread').filter(({ source }) => source === 'oneminute-research-v1').map(({ threadId }) => threadId));
    assert.equal(threads.size, 1, 'one conversation for all boards');
  });
  step('has the chats from when each board had its own, and continues and deletes them', async ({ app, main, agents, project }) => {
    await main.click(button('New chat'));
    await pickModel(main, models.claude);
    await ask(main, 'Plan the shop window');
    const sessions = join(app.data, 'claude', 'build-sessions'), rewrite = (path, change) => writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...change }));
    await app.restart(() => {
      // One chat belongs to a board that is open, the other one to a closed board.
      const chats = readdirSync(boards(project)).filter(name => name.endsWith('.json') && !name.startsWith('.')).map(name => join(boards(project), name)).filter(path => JSON.parse(readFileSync(path, 'utf8')).kind === 'research-conversation');
      assert.equal(chats.length, 1);
      rewrite(chats[0], { boardId: board(project, 'Default').id });
      const tagged = readdirSync(sessions).map(name => join(sessions, name)).filter(path => JSON.parse(readFileSync(path, 'utf8')).profile === 'research');
      assert.equal(tagged.length, 1);
      rewrite(tagged[0], { board: 'an-earlier-board' });
    });
    await go(app, 'Research');
    await main.click(button('Ask Research AI'));
    const row = text => ({ css: '.agent-recent-open', text });
    await main.click(row('Plan the shop window'));
    await main.see(said('Finished: Plan the shop window'), 20_000);
    await ask(main, 'Add more light');
    await main.click(button('Back to conversations'));
    await main.click(row('Add the prices'));
    await main.see(said('Still here.'), 20_000);
    await agents.script([]);
    await ask(main, 'Go on with the prices');
    assert.equal(asked(agents, 'codex', 'thread').filter(({ source }) => source === 'oneminute-research-v1').length, 1, 'the earlier conversation continued');
    await main.click(button('Back to conversations'));
    await main.click(button('Delete Plan the shop window'));
    await main.click({ css: '.agent-recent-confirm-delete' });
    await main.click({ css: '.agent-delete-confirm' });
    await main.gone(row('Plan the shop window'), 20_000);
    await main.click(row('Add the prices'));
    await main.see(said('Finished: Go on with the prices'), 20_000);
  });
  step('downloads the conversation, and keeps everything after a restart', async ({ app, main, project }) => {
    await main.click(button('Download conversation'));
    await main.see('Downloaded successfully', 20_000);
    await app.restart();
    await go(app, 'Research');
    await main.see({ css: '.tiptap p', text: 'Shoes cost 20 everywhere.' }, 20_000);
  });
});
