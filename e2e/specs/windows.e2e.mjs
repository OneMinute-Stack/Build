import assert from 'node:assert/strict';
import { answerProjectTrust, entry, files, go, journey, openFile, replaceText } from '../lib/journey.mjs';
import { button } from '../lib/chat.mjs';
import { createProject } from '../lib/project.mjs';

journey('Several windows', {}, step => {
  let second, other;
  step('opens a dropped folder in its own window', async ({ app, main, documents }) => {
    other = await createProject(documents, 'second shop', { 'only-here.txt': 'second\n' });
    await app.bridge.call('drop', { label: 'main', paths: [other.path] });
    const window = await main.until(async () => (await app.windows()).find(({ label }) => label !== 'main'), 'the second window', 20_000);
    second = app.page(window.label);
    await answerProjectTrust(app, other.path);
    await second.see(entry('only-here.txt'), 20_000);
    await main.see(entry('package.json'));
    assert.equal(await main.count(entry('only-here.txt')), 0);
  });
  step('keeps the windows apart', async ({ app, main, project }) => {
    // A window may only touch the project it has open.
    const answer = await second.eval(`(window.reached = null, window.__TAURI_INTERNALS__.invoke('workspace_read', { workspace: ${JSON.stringify(project.path)}, path: 'package.json' }).then(() => { window.reached = 'read'; }, error => { window.reached = 'refused'; }), true)`);
    assert.ok(answer);
    assert.equal(await main.until(() => second.eval('window.reached'), 'an answer'), 'refused');
    await openFile(app, 'docs/notes.txt');
    await replaceText(app, 'main window');
    assert.equal(await second.count({ role: 'tab', name: /notes/ }), 0);
  });
  step('shares settings between windows', async ({ app, main }) => {
    await go(app, 'Settings');
    await main.click({ role: 'button', name: 'Appearance', within: { role: 'navigation', name: 'Settings categories' } });
    const background = () => second.eval(`getComputedStyle(document.querySelector('.workspace')).backgroundColor`);
    const dark = await background();
    await main.click(button(/Light$/));
    await main.until(async () => await background() !== dark, 'the other window to follow');
    await main.click(button(/Dark$/));
  });
  step('opens an empty window and a project in it', async ({ app, main }) => {
    const before = (await app.windows()).map(({ label }) => label);
    await app.bridge.call('newWindow');
    const { label } = await main.until(async () => (await app.windows()).find(window => !before.includes(window.label)), 'the new window', 20_000);
    const third = app.page(label);
    await third.see(button(/Open a project/), 20_000);
    await app.bridge.call('close', { label });
    await main.until(async () => !(await app.windows()).some(window => window.label === label), 'the window to close');
  });
  step('closes the second window without touching the first', async ({ app, main }) => {
    await app.bridge.call('close', { label: second.label });
    await main.until(async () => (await app.windows()).length === 1, 'one window');
    await go(app, 'Explorer');
    await main.see(files);
  });
});
