import assert from 'node:assert/strict';
import { toNamespacedPath } from 'node:path';
import { editorText, entry, expand, journey, openFile, prepare, replaceText, tab, tabs, watch } from '../lib/journey.mjs';
import { mod } from '../lib/page.mjs';

const button = name => ({ role: 'button', name });
const dirty = name => ({ ...tab(name), name: new RegExp(`^${name}.*●`) });
const confirm = { role: 'dialog', name: 'Save your changes?' };

journey('Editing', {}, step => {
  step('opens, edits and saves a file', async ({ app, main, project }) => {
    await openFile(app, 'src/index.ts');
    await main.until(async () => (await editorText(app)).includes('console.log(total([1, 2, 3]));'), 'the file contents');
    await replaceText(app, 'export const saved = true;');
    await main.see(dirty('index.ts'));
    assert.match(project.read('src/index.ts'), /console\.log/, 'nothing is written before saving');
    await main.press('s', mod);
    await main.gone(dirty('index.ts'));
    assert.equal(project.read('src/index.ts'), 'export const saved = true;');
  });
  step('undoes and redoes', async ({ app, main }) => {
    const run = action => main.eval(`document.dispatchEvent(new Event('oms-${action}', { cancelable: true })), {}`);
    // Typing is undone in pieces, as in other editors.
    await main.until(async () => { if ((await editorText(app)).includes('console.log')) return true; await run('undo'); }, 'the earlier text');
    await main.until(async () => { if (await editorText(app) === 'export const saved = true;') return true; await run('redo'); }, 'the newer text');
  });
  step('asks before closing unsaved work', async ({ app, main, project }) => {
    await openFile(app, 'docs/notes.txt');
    await replaceText(app, 'draft');
    await main.see(dirty('notes.txt'));
    await main.click(button('Close notes.txt'));
    await main.click({ ...button('Cancel'), within: confirm });
    await main.see(dirty('notes.txt'));
    await main.click(button('Close notes.txt'));
    await main.click({ ...button('Don’t save'), within: confirm });
    await main.gone(tab('notes.txt'));
    assert.equal(project.read('docs/notes.txt'), 'remember the milk\n');
    await openFile(app, 'docs/notes.txt');
    await replaceText(app, 'kept');
    await main.see(dirty('notes.txt'));
    await main.click(button('Close notes.txt'));
    await main.click({ ...button('Save'), within: confirm });
    await main.gone(tab('notes.txt'));
    assert.equal(project.read('docs/notes.txt'), 'kept');
  });
  step('moves between tabs', async ({ app, main }) => {
    await openFile(app, 'package.json');
    await openFile(app, 'src/cart.ts');
    const active = async name => main.until(async () => (await main.state(tab(name))).selected, name);
    await active('cart.ts');
    await app.shortcut('previous-tab');
    await active('package.json');
    await app.shortcut('next-tab');
    await active('cart.ts');
    await app.shortcut('close-tab');
    await main.gone(tab('cart.ts'));
  });
  step('formats a document', async ({ app, main, project }) => {
    await project.write('messy.json', '{"b":1,\n"a":[1,2]}');
    await main.click(button('Refresh Explorer'));
    await openFile(app, 'messy.json');
    await main.until(async () => (await editorText(app)).startsWith('{"b"'), 'the file');
    await main.click({ css: '.monaco-editor .view-lines' });
    await main.press('F', { shiftKey: true, altKey: true });
    await main.until(async () => (await editorText(app)).includes('{ "b": 1, "a": [1, 2] }'), 'the formatted text', 20_000);
    await main.press('s', mod);
    await main.gone(dirty('messy.json'));
    assert.equal(project.read('messy.json'), '{ "b": 1, "a": [1, 2] }\n');
  });
  step('goes to a definition through the project’s import aliases', async ({ app, main, project }) => {
    await project.write('tsconfig.json', '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }');
    await project.write('src/pay.ts', 'import { total } from "@/cart";\n\nexport const due = total([4, 5]);\n');
    await main.click(button('Refresh Explorer'));
    await openFile(app, 'src/pay.ts');
    await main.click({ css: '.view-line span span', text: /^total$/, nth: 0 });
    await main.press('F12');
    await main.see(tab('cart.ts'), 20_000);
    await main.see(/Ln 1\s*, Col 17/);
  });
  step('notices when a saved file changed on disk', async ({ app, main, project }) => {
    await openFile(app, 'package.json');
    await project.write('package.json', '{ "name": "changed outside" }\n');
    await replaceText(app, '{ "name": "mine" }');
    await main.press('s', mod);
    await main.see(/changed (?:on disk|outside)|modified (?:on disk|outside)/i);
    assert.match(project.read('package.json'), /changed outside/, 'the other change is not overwritten');
  });
});

journey('Returning to work', {}, step => {
  const checkRestored = async (app, project) => {
    await app.main.see(entry('src'), 20_000);
    await app.main.see(tab('cart.ts'));
    await app.main.see(dirty('notes.txt'));
    await app.main.until(async () => await editorText(app) === 'not saved yet', 'the unsaved text');
    assert.notEqual(project.read('docs/notes.txt'), 'not saved yet');
  };
  step('reopens the project, its tabs and unsaved text after a crash', async ({ app, main, project }) => {
    await openFile(app, 'src/cart.ts');
    await openFile(app, 'docs/notes.txt');
    await replaceText(app, 'not saved yet');
    await main.see(dirty('notes.txt'));
    // Rust uses the canonical Windows namespace as the recovery key.
    const workspace = toNamespacedPath(project.path);
    await main.until(async () => JSON.stringify(await app.invoke('ide_session', { workspace })).includes('not saved yet'), 'the draft to be kept');
    await app.crash();
    await checkRestored(app, project);
  });
  step('asks about unsaved text when the window closes', async ({ app, main, project }) => {
    await app.bridge.call('close', { label: 'main' });
    await main.click({ ...button('Cancel'), within: confirm });
    await main.gone(confirm);
    assert.equal(project.read('docs/notes.txt') === 'not saved yet', false);
    await app.bridge.call('close', { label: 'main' });
    await main.click({ ...button(/^Save/), within: confirm });
    await main.until(() => project.read('docs/notes.txt') === 'not saved yet', 'the text to be saved');
    // Saving finishes before the webview closes. Do not let teardown start a
    // final page inspection while the native window is being destroyed.
    await main.until(async () => app.child.exitCode === 0 ||
      !(await app.webviews()).some(view => view.label === 'main'), 'the saved window to close');
  });
});
