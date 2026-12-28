import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerProjectTrust, entry, journey, openProject, prepare, watch } from '../lib/journey.mjs';
import { createProject } from '../lib/project.mjs';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
const notes = JSON.parse(readFileSync(new URL('../../src/services/settings/releaseNotes.json', import.meta.url)));
const os = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform];
const key = 'oms.ide.last-installed-version';
const button = name => ({ role: 'button', name });
const dialog = { role: 'dialog', name: `What’s new in Build ${version}` };

// Simulate the previous binary's stored version, never run a package installer.
async function restartFrom(app, previous) {
  await app.invoke('storage_write', { key, value: JSON.stringify(previous) });
  await app.restart();
  await watch(app);
}

journey('Update changelog', { project: false }, step => {
  step('skips a fresh install, then shows the installed version after an upgrade', async ({ app, main }) => {
    await prepare(app);
    assert.equal(await main.count(dialog), 0);
    await restartFrom(app, '0.0.1');
    await main.see(dialog);
    await main.see('Update installed');
    if (notes.version === version) {
      for (const item of notes.highlights) await main.see(item.title);
      await main.click(button('Full release notes'));
      for (const item of notes.details) await main.see(item.title);
      await main.click(button('Show less'));
      await main.gone(notes.details[0].title);
    } else {
      await main.click(button('Full release notes'));
      assert.equal((await app.opened()).at(-1), `https://github.com/OneMinute-Stack/Build/releases/tag/${os}-v${version}`);
    }
    await main.click(button('Got it'));
    await main.gone(dialog);
    await app.restart();
    await main.see(button(/Open a project/));
    assert.equal(await main.count(dialog), 0);
  });
  step('skips downgrades and supports closing the notes on a restored project', async ({ app, main, documents }) => {
    await restartFrom(app, '999.0.0');
    await main.see(button(/Open a project/));
    assert.equal(await main.count(dialog), 0);
    const project = await createProject(documents, 'updated', { 'after.txt': 'test' });
    await openProject(app, project);
    await restartFrom(app, '0.0.1');
    await main.see(dialog);
    await main.click(button('Close release notes'));
    await main.gone(dialog);
    await main.see(entry('after.txt'));
  });
  step('waits for permission and the denial message before showing the changelog', async ({ app, main, documents }) => {
    const folder = await createProject(documents, 'untrusted after update');
    await app.invoke('storage_write', { key: 'oms.ide.last-project', value: JSON.stringify(folder.path) });
    await restartFrom(app, '0.0.1');
    await answerProjectTrust(app, folder.path, false);
    await main.see({ role: 'status', text: 'without your permission' });
    assert.equal(await main.count(dialog), 0);
    await main.see(dialog);
    await main.click(button('Got it'));
    await main.see(button(/Open a project/));
    assert.equal(folder.has('.oneminute'), false);
  });
});
