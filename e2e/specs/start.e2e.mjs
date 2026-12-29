import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { answerProjectTrust, entry, journey, openProject, prepare, watch } from '../lib/journey.mjs';
import { createProject } from '../lib/project.mjs';

const button = name => ({ role: 'button', name });
const dialog = { role: 'dialog' };

journey('First start', { project: false, connected: [] }, step => {
  const checkSidebar = main => main.until(() => main.eval(`(() => {
    const sidebar = document.querySelector('.tour-sidebar');
    if (!sidebar?.naturalWidth) return false;
    const rail = sidebar.getBoundingClientRect();
    const stage = sidebar.parentElement.getBoundingClientRect();
    return rail.left === stage.left && rail.width > 0 && Math.abs(rail.height - stage.height) < 1;
  })()`), 'the workspace sidebar along the left edge of the tour');

  step('introduces Build and moves between the pages', async ({ app, main }) => {
    await watch(app);
    await main.see({ role: 'heading', name: 'Your entire product, in one workspace.' });
    await checkSidebar(main);
    await main.click(button('Continue'));
    await main.see({ role: 'heading', name: 'From idea to working product.' });
    await checkSidebar(main);
    await main.click(button('Back'));
    await main.see({ role: 'heading', name: 'Your entire product, in one workspace.' });
    await main.click(button('Continue'));
    await main.click(button('Continue'));
    await main.see({ role: 'heading', name: 'Connect your agents' });
    await checkSidebar(main);
  });
  step('connects Codex through its own sign-in page', async ({ app, main, agents }) => {
    await main.click(button('Connect Codex'));
    await main.see('Finish signing in to Codex in your browser');
    assert.match((await app.opened()).at(-1), /^https:\/\/auth\.openai\.com\//);
    await main.click(button('Cancel Codex sign-in'));
    await main.click(button('Connect Codex'));
    await main.see('Finish signing in to Codex in your browser');
    await agents.setAccount('codex', { connected: true });
    await main.gone({ role: 'button', name: /Codex/ }, 20_000);
    await main.see('Signed in with ChatGPT Pro');
  });
  step('connects Claude Code through its own sign-in', async ({ main, agents }) => {
    await main.click(button('Connect Claude Code'));
    await main.see(button('Cancel Claude Code sign-in'));
    await agents.setAccount('claude', { connected: true });
    await main.gone({ role: 'button', name: /Claude Code/ }, 20_000);
    await main.see('Claude Max');
  });
  step('finishes on the home screen and stays finished after a restart', async ({ app, main }) => {
    await main.click(button('Get Started'));
    await main.see(button(/Open a project/));
    await app.restart();
    await app.main.see(button(/Open a project/));
    assert.equal(await app.main.count(button('Skip')), 0);
  });
});

journey('An empty window', { project: false, env: { BUILD_E2E_BLANK: '1' } }, step => {
  step('loads its page again by itself', async ({ app, main }) => {
    assert.match(app.log, /main does not load [^]*main is still empty, loading it again/);
    await main.see(button('Skip'));
  });
});

journey('Project trust', { project: false }, step => {
  step('declining leaves Home and Recent projects untouched', async ({ app, main, documents }) => {
    await prepare(app);
    const project = await createProject(documents, 'untrusted');
    await main.click(button(/Open a project/));
    await app.answer('folder', project.path);
    await answerProjectTrust(app, project.path, false);
    await main.see({ role: 'status', text: 'without your permission' });
    assert.equal(await main.count({ css: '.recent-project' }), 0);
    assert.equal(project.has('.oneminute'), false);
    await openProject(app, project);
  });
  step('shares one approval across two windows opening the same folder', async ({ app, main, documents }) => {
    const project = await createProject(documents, 'shared', { 'shared.txt': 'shared' });
    for (let i = 0; i < 2; i++) await app.bridge.call('drop', { label: 'main', paths: [project.path] });
    const windows = await main.until(async () => {
      const others = (await app.windows()).filter(window => window.label !== 'main');
      return others.length === 2 && others;
    }, 'two project windows');
    await answerProjectTrust(app, project.path);
    for (const { label } of windows) await app.page(label).see(entry('shared.txt'));
    assert.equal((await app.bridge.call('system')).dialogs.length, 0);
  });
});

journey('Projects', { project: false }, step => {
  step('creates a project and refuses bad names', async ({ app, main, documents }) => {
    await prepare(app);
    await main.click(button(/Create a project/));
    await main.fill({ role: 'textbox', name: 'Project name' }, 'bad/name');
    await main.click({ ...button('Create project'), within: dialog });
    await main.see({ role: 'status', text: 'valid project folder name' });
    await main.fill({ role: 'textbox', name: 'Project name' }, 'first app');
    await main.click({ ...button('Create project'), within: dialog });
    await app.answer('folder', documents, shown => assert.equal(shown.title, 'Choose where to create your project'));
    await answerProjectTrust(app, join(documents, 'first app'));
    await main.see(button('first app'));
    assert.ok(existsSync(join(documents, 'first app')));
  });
  step('remembers trust across restarts and keeps the current project when access is denied', async ({ app, documents }) => {
    await app.restart();
    // Build reopens the last project; the command palette can open another.
    await app.main.see(button('first app'));
    await watch(app);
    const second = await createProject(documents, 'second app');
    await app.shortcut('open');
    await app.answer('folder', null);
    // The native reply arrives before the workspace re-enables Open Project.
    await app.main.until(async () => !(await app.main.state(button('first app'))).disabled, 'the project picker to close');
    await app.shortcut('open');
    await app.answer('folder', second.path);
    await answerProjectTrust(app, second.path, false);
    await app.main.see({ role: 'status', text: 'without your permission' });
    await app.main.see(button('first app'));
    assert.equal(await app.main.count(entry('src')), 0);
    await app.shortcut('open');
    await app.answer('folder', second.path);
    await answerProjectTrust(app, second.path);
    await app.main.see(button('second app'));
    await app.main.see(entry('src'));
  });
  step('requires fresh permission for a replacement folder on startup and in Recent projects', async ({ app, documents }) => {
    const path = join(documents, 'second app');
    await app.restart(async () => {
      await rename(path, join(documents, 'old copy'));
      await createProject(documents, 'second app', { 'replacement.txt': 'new folder' });
    });
    await answerProjectTrust(app, path, false);
    await app.main.see({ role: 'status', text: 'without your permission' });
    await app.main.see(button(/Open a project/));
    assert.equal(await app.main.count(entry('replacement.txt')), 0);
    await app.main.click({ css: '.recent-project', text: 'second app' });
    await answerProjectTrust(app, path);
    await app.main.see(entry('replacement.txt'));
  });
});

journey('Cloning', { project: false }, (step, world) => {
  let server, remote;
  step('clones a repository and opens it', async ({ app, main, documents }) => {
    remote = (await createProject(app.directory, 'remote')).repository();
    remote.git('update-server-info');
    // Git's plain HTTP protocol only needs the files inside .git.
    server = createServer((request, response) => {
      const file = join(remote.path, '.git', decodeURIComponent(new URL(request.url, 'http://x').pathname).replace('/shop.git/', ''));
      if (!existsSync(file) || file.endsWith('.git')) { response.writeHead(404).end(); return; }
      response.end(readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    server.unref();
    await appendFile(join(app.home, '.gitconfig'), `[url "http://127.0.0.1:${server.address().port}/"]\n\tinsteadOf = https://git.example.com/\n`);
    await prepare(app);
    await main.click(button(/Clone a repository/));
    await main.fill({ role: 'textbox', name: 'Repository URL' }, 'https://user:secret@git.example.com/shop.git');
    await main.click({ ...button('Clone repository'), within: dialog });
    await main.see({ role: 'status', text: 'without embedded passwords' });
    await main.fill({ role: 'textbox', name: 'Repository URL' }, 'https://git.example.com/shop.git');
    await main.click({ ...button('Clone repository'), within: dialog });
    await app.answer('folder', documents);
    await answerProjectTrust(app, join(documents, 'shop'));
    await main.see(entry('src'), 30_000);
    assert.equal(readFileSync(join(documents, 'shop', 'README.md'), 'utf8'), remote.read('README.md'));
  });
  step('forgets a recent project that was removed', async ({ app, documents }) => {
    server.close();
    await app.restart(() => rename(join(documents, 'shop'), join(documents, 'gone')));
    await app.main.see(button(/Open a project/));
    await app.main.gone({ css: '.recent-project' });
  });
});
