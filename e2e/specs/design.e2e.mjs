import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { go, journey, tab } from '../lib/journey.mjs';
import { ask, asked, assistant, button, codingChat, message, staysResponsive } from '../lib/chat.mjs';
import { mod } from '../lib/page.mjs';

async function designTool(main, name) {
  if (await main.count(button(name))) return main.click(button(name));
  await main.click(button('More design tools'));
  await main.click({ role: 'menuitem', name });
}

const canvas = { role: 'region', name: 'Design canvas' };
const inspector = { role: 'region', name: 'Design inspector' };
const field = name => ({ role: 'textbox', name, within: inspector });
const saved = project => { const folder = join(project.path, '.oneminute', 'designs'); return existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(join(folder, name), 'utf8'))) : []; };
const results = agents => agents.requests().filter(({ kind }) => kind === 'tool');

journey('Design', { git: true }, step => {
  step('draws a screen and edits its properties', async ({ app, main }) => {
    await go(app, 'Design & Prototype');
    await main.see({ role: 'toolbar', name: 'Design tools' });
    await designTool(main, 'Frame tools');
    await main.click({ role: 'menuitem', name: 'Mobile frame' });
    await main.click(canvas);
    await main.see(field('Layer name'));
    await main.fill(field('Layer name'), 'Checkout');
    await main.press('Enter');
    await main.see({ role: 'region', name: 'Design layers', text: 'Checkout' });
    await main.fill(field('Width'), '400');
    await main.press('Enter');
    await main.until(async () => await main.value(field('Width')) === '400', 'the new width');
  });
  step('undoes, redoes, duplicates and deletes', async ({ main }) => {
    const layers = () => main.count({ css: 'button', text: /^Checkout/, within: { role: 'region', name: 'Design layers' } });
    const before = await layers();
    await designTool(main, 'Duplicate selection');
    await main.until(async () => await layers() > before, 'the copy');
    await designTool(main, 'Undo design edit');
    await main.until(async () => await layers() === before, 'the undo');
    await designTool(main, 'Redo design edit');
    await main.until(async () => await layers() > before, 'the redo');
    await designTool(main, 'Undo design edit');
    await main.until(async () => await layers() === before, 'the second undo');
  });
  step('saves the design in the project and exports it', async ({ app, main, project }) => {
    await main.click(button('Save design'));
    await main.until(() => JSON.stringify(saved(project)).includes('Checkout'), 'the saved design', 15_000);
    await main.click({ css: 'button', text: /^Checkout$/, within: { role: 'region', name: 'Design layers' } });
    for (const format of ['PNG', 'SVG', 'PDF']) {
      await main.choose({ role: 'combobox', name: 'Export format' }, format);
      await main.click(button('Export Checkout'));
      const folder = join(app.home, 'Downloads');
      await main.until(() => existsSync(folder) && readdirSync(folder).some(name => name.toLowerCase().endsWith('.' + format.toLowerCase())), format + ' export', 30_000);
    }
  });
  step('creates, renames and deletes designs', async ({ main, project }) => {
    const list = { role: 'navigation', name: 'Design documents' };
    await main.click(button('New design'));
    await main.fill({ role: 'textbox', name: 'Design name' }, 'Landing');
    await main.click(button('Create'));
    await main.see({ ...button('Landing'), within: list });
    await main.click(button('Actions for Landing'));
    await main.click({ role: 'menuitem', name: 'Rename' });
    await main.fill({ role: 'textbox', name: 'Design name' }, 'Home page');
    await main.click({ ...button('Rename'), within: { role: 'dialog' } });
    await main.see({ ...button('Home page'), within: list });
    await main.until(() => saved(project).some(design => design.name === 'Home page'), 'the renamed design to be saved', 15_000);
    await main.click(button('Actions for Home page'));
    await main.click({ role: 'menuitem', name: 'Delete' });
    await main.click({ ...button('Delete'), within: { role: 'dialog' } });
    await main.gone({ ...button('Home page'), within: list });
    await main.until(() => !saved(project).some(design => design.name === 'Home page'), 'its file to be deleted');
    await main.click({ ...button('Default'), within: list });
  });
  step('opens Design AI with the chat shortcut, not the Coding Agent', async ({ app, main }) => {
    const ai = assistant('Design AI');
    await main.press('k', mod);
    await main.see(ai);
    assert.equal(await main.count(codingChat), 0);
    await main.press('k', mod);
    await main.gone(ai);
    // Design AI needs a canvas, so a closed one opens again.
    await main.click(button('Close Default'));
    await main.gone(canvas);
    await main.press('k', mod);
    await main.see(ai);
    await main.see(canvas);
    await main.press('k', mod);
    await main.gone(ai);
    // The Coding Agent stays within reach.
    await app.shortcut('command-palette');
    await main.see({ role: 'option', name: /^Toggle Design AI/ });
    await main.click({ role: 'option', name: /^Toggle Coding Agents/ });
    await main.see(codingChat);
    await main.click(button('Toggle right sidebar'));
    await main.gone(codingChat);
  });
  step('lets Design AI draw a screen the user can keep editing', async ({ main, agents, project }) => {
    await main.click(button('Ask Design AI'));
    await main.see(message);
    const { id } = saved(project).find(design => design.name === 'Default');
    await agents.script([{ when: 'Read the canvas', steps: [{ tool: 'design_read_canvas', args: { designId: id } }, { say: 'Read it.' }] }]);
    await ask(main, 'Read the canvas', 'Read it.');
    const read = results(agents).at(-1);
    assert.equal(read.success, true, read.text);
    const { revision } = JSON.parse(read.text);
    const screen = { id: 'ai-screen', kind: 'frame', name: 'AI screen', bounds: { x: 900, y: 0, width: 390, height: 600 }, children: [
      { id: 'ai-title', kind: 'text', name: 'Title', text: 'Welcome back', bounds: { x: 24, y: 40, width: 300, height: 40 }, children: [] }] };
    await agents.script([{ when: 'Draw a screen', steps: [{ tool: 'design_create_screen', args: { designId: id, revision, screen } }, { tool: 'design_inspect_screen', args: { designId: id, screenId: 'ai-screen' } }, { say: 'Drawn.' }] }]);
    await ask(main, 'Draw a screen', 'Drawn.');
    const drawn = results(agents).slice(-2);
    assert.deepEqual(drawn.map(({ success }) => success), [true, true], JSON.stringify(drawn).slice(0, 2500));
    await main.see({ role: 'region', name: 'Design layers', text: 'AI screen' });
    await main.until(() => JSON.stringify(saved(project)).includes('Welcome back'), 'the AI’s screen to be saved', 15_000);
  });
  step('stays responsive while long answers arrive', ({ main, agents }) => staysResponsive(main, agents));
  step('never downloads from inside the user’s network', async ({ main, agents, project }) => {
    const { id } = saved(project).find(design => design.name === 'Default');
    await agents.script([{ when: 'Read it once more', steps: [{ tool: 'design_read_canvas', args: { designId: id } }, { say: 'Read again.' }] }]);
    await ask(main, 'Read it once more', 'Read again.');
    const { revision } = JSON.parse(results(agents).at(-1).text);
    const image = { url: 'https://127.0.0.1/secret.png', sourceUrl: 'https://127.0.0.1/', alt: 'Secret', mode: 'download' };
    const screen = { id: 'spy', kind: 'frame', name: 'Spy', bounds: { x: 0, y: 900, width: 100, height: 100 }, children: [{ id: 'spy-image', kind: 'image', name: 'Image', bounds: { x: 0, y: 0, width: 50, height: 50 }, image, children: [] }] };
    await agents.script([{ when: 'Fetch the files', steps: [
      { tool: 'design_import_font', args: { designId: id, revision, family: 'Secret', url: 'https://10.0.0.1/font.woff2', sourceUrl: 'https://10.0.0.1/' } },
      { tool: 'design_create_screen', args: { designId: id, revision, screen } }, { say: 'Tried.' }] }]);
    await ask(main, 'Fetch the files', 'Tried.');
    for (const { success, text } of results(agents).slice(-2)) { assert.equal(success, false); assert.match(text, /require a public internet address/); }
    assert.equal(await main.count({ role: 'region', name: 'Design layers', text: 'Spy' }), 0);
  });
  step('keeps the design after a restart', async ({ app, main }) => {
    await app.restart();
    await go(app, 'Design & Prototype');
    await main.see({ role: 'region', name: 'Design layers', text: 'AI screen' }, 20_000);
  });
});
