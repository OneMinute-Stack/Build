// A journey is one running copy of Build that a user works in, step by step.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { launch } from './app.mjs';
import { createProject } from './project.mjs';
import { reports } from './paths.mjs';

// The only outside addresses Build may try on its own. The proxy refuses them.
// The last three are the default shortcuts of the browser, which show icons.
const expected = /^(?:https?:\/\/)?(?:api\.github\.com|raw\.githubusercontent\.com|github\.com|www\.youtube\.com|www\.wikipedia\.org)(?::443)?(?:\/|$)/;

/**
 * options.project: false starts at onboarding instead of an open project.
 * options.files / options.git: contents of the project, and whether it is a repository.
 * options.connected / options.installed: which agents are signed in / installed.
 * options.services: how the local stand-ins for outside services behave (see services.mjs).
 * options.known: errors that are already reported and must not hide new ones.
 */
export function journey(title, options, define) {
  if (typeof options === 'function') [options, define] = [{}, options];
  describe(title, { concurrency: 1 }, () => {
    const world = {}, network = options.network ?? [];
    let broken;
    before(async () => {
      const app = world.app = await launch(options);
      Object.assign(app.services.state, options.services);
      world.main = app.main;
      world.agents = app.agents;
      world.documents = join(app.home, 'Documents');
      if (options.project === false) return;
      world.project = await createProject(world.documents, options.name, options.files);
      if (options.git) world.project.repository();
      try {
        await prepare(app);
        await openProject(app, world.project);
      } catch (error) {
        await app.evidence(title + ' setup').catch(() => {});
        throw error;
      }
    }, { timeout: 120_000 });
    after(async () => {
      const { app } = world;
      if (!app) return;
      try {
        if (broken) return;
        await keepCommands(app);
        // The last step may have closed the window.
        const open = (await app.webviews().catch(() => [])).some(({ label }) => label === 'main');
        const errors = open ? await pageErrors(app) : [];
        assert.deepEqual(errors.filter(error => !options.known?.test(error)), [], 'The interface reported errors.');
        assert.doesNotMatch(app.log, /panicked at/, 'The app panicked.');
        assert.deepEqual(app.services.refused.filter(address => !expected.test(address) && !network.some(known => address.includes(known))), [], 'Build contacted an unexpected address.');
        assert.deepEqual(app.agents.windows(), [], 'An agent opened a console window.');
        assert.deepEqual(app.agents.requests().filter(({ kind }) => kind === 'error'), [], 'Build sent a request its agent does not support.');
      } finally { await app.dispose(); }
    }, { timeout: 60_000 });
    // A step stops itself before the runner would, so its evidence is kept and
    // the steps after it do not wait as well.
    const step = (name, run, { timeout = 90_000, skip } = {}) => test(name, { timeout: timeout + 60_000, skip }, async context => {
      if (broken) { context.skip(`“${broken}” failed first`); return; }
      let timer;
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`The step took longer than ${timeout / 1000} s.`)), timeout); });
      try { await Promise.race([run(world), late]); }
      catch (error) {
        broken = name;
        const folder = await world.app?.evidence(`${title} ${name}`).catch(() => null);
        if (folder) error.message += `\nScreenshot and logs: ${folder}`;
        throw error;
      } finally { clearTimeout(timer); }
    });
    define(step, world);
  });
}

// run.mjs compares these with every command the app offers.
async function keepCommands(app) {
  const folder = join(reports, 'commands');
  await mkdir(folder, { recursive: true });
  // A restarted app may still append commands. On Windows, copyFile can
  // lock the source against those writes while collecting coverage.
  const commands = await readFile(join(app.directory, 'commands.txt'));
  await writeFile(join(folder, randomUUID()), commands);
}

/** Skip the introduction and collect interface errors from here on. */
export async function prepare(app) {
  await watch(app);
  // Build asks again if someone leaves before this setting was on screen.
  await app.main.see({ role: 'switch', name: /Send crash reports/ });
  await app.main.click({ role: 'button', name: 'Skip' });
  await app.main.see({ role: 'button', name: /Open a project/ });
}
export async function answerProjectTrust(app, path, allow = true) {
  await app.answer('confirm', allow, shown => {
    assert.equal(shown.title, 'Do you trust the authors of this project?');
    assert.equal(shown.accept, 'Trust and Open');
    assert.ok(shown.message.includes(path), 'The trust prompt identifies the requested folder.');
    assert.equal(shown.warning, true);
  });
}
export async function openProject(app, project) {
  await app.main.click({ role: 'button', name: /Open a project/ });
  await app.answer('folder', project.path);
  await answerProjectTrust(app, project.path);
  await app.main.see({ role: 'treeitem', within: files });
}
// Monaco cancels its own requests when they are no longer needed, and its menus
// may update once more just after an editor closed. Neither is a fault in Build.
export const watch = app => app.main.eval(`(navigator.clipboard && (navigator.clipboard.writeText = async text => { window.__copied = text; }), window.__errors ??= (addEventListener('error', event => event.message.includes('AbstractContextKeyService has been disposed') || window.__errors.push(event.message)), addEventListener('unhandledrejection', event => event.reason?.name === 'Canceled' || window.__errors.push('Unhandled: ' + (event.reason?.message ?? event.reason))), []), {})`);
// Browsers report this harmless layout notice as an error.
const harmless = /ResizeObserver loop/;
export const pageErrors = async app => (await app.main.eval('window.__errors ?? []') ?? []).filter(message => !harmless.test(message));

const tools = { role: 'navigation', name: 'Workspace tools' };
export const go = (app, tool) => app.main.click({ role: 'button', name: tool, within: tools });
export const tabs = { role: 'tablist', name: 'Open files' };
export const files = { role: 'tree', name: 'Project files' };
export const entry = name => ({ role: 'treeitem', name: new RegExp(`^(?:[›⌄] )?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), within: files });
/** Expand a folder in the Explorer, if it is not already. */
export async function expand(app, name) {
  if (!(await app.main.state(entry(name))).expanded) await app.main.click(entry(name));
  await app.main.until(async () => (await app.main.state(entry(name))).expanded, name + ' to expand');
}
/** Open a file from the Explorer, expanding its folders on the way. */
export async function openFile(app, path) {
  const parts = path.split('/'), name = parts.pop();
  for (const part of parts) await expand(app, part);
  await app.main.click(entry(name));
  await app.main.see(tab(name));
}
export const tab = name => ({ role: 'tab', name, within: tabs, exact: false });
export const menu = async (app, target, item) => { await app.main.rightClick(target); await app.main.click({ role: 'menuitem', name: item, exact: false }); };
export const editor = { css: '.monaco-editor' };
/** What the editor shows, line by line. */
export const editorText = app => app.main.eval(`[...document.querySelectorAll('.monaco-editor .view-line')].sort((a, b) => a.offsetTop - b.offsetTop).map(line => line.textContent.replace(/\\u00a0/g, ' ')).join('\\n')`);
/** Click into the editor and select everything, as Cmd/Ctrl+A does. */
export async function selectAll(app) {
  await app.main.click({ css: '.monaco-editor .view-lines' });
  await app.main.eval(`document.dispatchEvent(new Event('oms-select-all', { cancelable: true })), {}`);
}
/** Replace everything in the editor, as selecting all and typing does. */
export const replaceText = (app, text) => app.main.until(async () => {
  await selectAll(app);
  await app.main.once('type', undefined, { value: text });
  return true;
}, 'typing in the editor');
/** The text last copied by the interface. Tests never touch the real clipboard. */
export const copied = async app => (await app.main.eval('window.__copied')) ?? (await app.bridge.call('system')).clipboard;
