import assert from 'node:assert/strict';
import { editorText, go, journey, tab } from '../lib/journey.mjs';
import { mod } from '../lib/page.mjs';

const button = name => ({ role: 'button', name });
const query = { role: 'textbox', name: 'Search codebase' };
const summary = { css: '.search-summary' };

journey('Search', { files: { 'a.txt': 'Apple apple pineapple\n', 'b.md': 'an apple a day\n', 'src/c.ts': 'const apples = 12;\n', 'node_modules/x/index.js': 'apple\n' }, git: true }, step => {
  step('finds text across the project and opens a match', async ({ app, main }) => {
    await app.shortcut('search');
    await main.fill(query, 'apple');
    await main.see({ ...summary, text: /5 results? in 3 files?/ });
    await main.click({ css: '.search-result', text: 'const apples' });
    await main.see(tab('c.ts'));
    await main.until(async () => (await editorText(app)).includes('apples = 12'), 'the match');
  });
  step('narrows the search', async ({ main }) => {
    await main.click(button('Match case'));
    await main.see({ ...summary, text: /4 results?/ });
    await main.click(button('Match whole word'));
    await main.see({ ...summary, text: /2 results?/ });
    await main.click(button('Match case'));
    await main.click(button('Match whole word'));
    await main.click(button('Use regular expression'));
    await main.fill(query, 'apples? = \\d+');
    await main.see({ ...summary, text: /1 result/ });
    await main.click(button('Use regular expression'));
    await main.click(button('Toggle file filters'));
    await main.fill(query, 'apple');
    await main.fill({ role: 'textbox', name: 'Files to include' }, '*.md');
    await main.see({ ...summary, text: /1 result/ });
    await main.fill({ role: 'textbox', name: 'Files to include' }, '');
  });
  step('replaces one match, then all of them after confirmation', async ({ main, project }) => {
    await main.click(button('Toggle replace'));
    await main.fill({ role: 'textbox', name: 'Replace with' }, 'pear');
    await main.see({ ...summary, text: /5 results?/ });
    await main.click(button(/^Replace match at b\.md/));
    await main.until(() => project.read('b.md') === 'an pear a day\n', 'one replacement');
    assert.equal(project.read('a.txt'), 'Apple apple pineapple\n');
    await main.see({ ...summary, text: /4 results?/ });
    await main.click(button('Replace all results'));
    await main.click({ ...button('Replace all'), within: { css: '.search-confirm' } });
    await main.until(() => project.read('a.txt') === 'pear pear pinepear\n', 'every replacement');
    // Open files stay unsaved, so the change can be undone.
    assert.equal(project.read('src/c.ts'), 'const apples = 12;\n');
    await main.click({ css: '.monaco-editor .view-lines' });
    await main.press('s', mod);
    await main.until(() => project.read('src/c.ts') === 'const pears = 12;\n', 'the open file to be saved');
    assert.equal(project.read('node_modules/x/index.js'), 'apple\n', 'dependencies are left alone');
  });
});

journey('Commands', {}, step => {
  const palette = { role: 'dialog', name: 'Command palette' };
  step('runs commands from the palette', async ({ app, main }) => {
    await app.shortcut('command-palette');
    await main.fill({ role: 'combobox', name: 'Search commands' }, 'nothing like this');
    await main.see('No matching commands');
    await main.fill({ role: 'combobox', name: 'Search commands' }, 'source control');
    await main.press('Enter');
    await main.gone(palette);
    await main.see({ role: 'heading', name: 'Source Control' });
  });
  step('opens every page from the sidebar, by name and by shortcut', async ({ app, main }) => {
    const names = await main.names({ css: 'button', within: { role: 'navigation', name: 'Workspace tools' } });
    assert.ok(names.length >= 9, names.join(', '));
    for (const name of names) {
      await go(app, name);
      await main.see({ css: '#root > *' });
      await new Promise(resolve => setTimeout(resolve, 300));
      const text = await main.text({ css: '#root' });
      assert.doesNotMatch(text, /something went wrong|unexpected error/i, name);
    }
    await app.shortcut('page-1');
    await main.see({ role: 'tree', name: 'Project files' });
    await app.shortcut('profile');
    await main.see({ role: 'region', name: 'Profile' });
    await app.shortcut('page-1');
    await main.gone({ role: 'region', name: 'Profile' });
    await main.see({ role: 'tree', name: 'Project files' });
  });
  step('shows and hides the panels', async ({ app, main }) => {
    const tree = { role: 'tree', name: 'Project files' };
    await app.shortcut('sidebar');
    await main.gone(tree);
    await app.shortcut('sidebar');
    await main.see(tree);
    const before = await main.eval('getComputedStyle(document.documentElement).zoom + document.body.style.zoom + devicePixelRatio + innerWidth');
    await app.shortcut('zoom-in');
    await main.until(async () => await main.eval('getComputedStyle(document.documentElement).zoom + document.body.style.zoom + devicePixelRatio + innerWidth') !== before, 'the larger interface');
    await app.shortcut('zoom-out');
  });
});
