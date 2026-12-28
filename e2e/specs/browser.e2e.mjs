import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { go, journey } from '../lib/journey.mjs';
import { button } from '../lib/chat.mjs';
import { png } from '../lib/project.mjs';

const home = { role: 'textbox', name: 'Search the web or enter a URL' };
const address = { role: 'textbox', name: 'Search or enter a URL' };
const tabs = { role: 'tablist', name: 'Browser tabs' };
const page = title => ({ role: 'tab', name: title, exact: false, within: tabs });

journey('Browser', {}, step => {
  let origin, nowhere, release;
  let stalled = false;
  const server = createServer((request, response) => {
    if (request.url === '/stalled' && !stalled) { stalled = true; return; }
    if (request.url === '/favicon.ico') { response.setHeader('content-type', 'image/png').end(png); return; }
    if (request.url === '/never.png') { release = () => response.setHeader('content-type', 'image/png').end(png); return; }
    const name = request.url.slice(1) || 'home';
    if (name === 'file') response.setHeader('content-disposition', 'attachment; filename="notes.html"');
    response.setHeader('content-type', 'text/html').end(`<title>Page ${name}</title><h1>${name}</h1><a href="/next">Next</a>${name === 'slow' ? '<img src="/never.png">' : ''}<script>window.visits = Number(sessionStorage.visits ?? 0) + 1; sessionStorage.visits = visits</script>`);
  });
  const opened = async app => (await app.webviews()).filter(({ label }) => label.startsWith('browser-'));
  const shown = async (app, path) => (await opened(app)).find(({ url }) => url === origin + path);
  step('opens an address in a separate page that cannot reach the app', async ({ app, main }) => {
    origin = await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://localhost:${server.address().port}`)));
    server.unref();
    await go(app, 'Browser');
    await main.fill(home, origin.slice(7) + '/one');
    await main.press('Enter');
    await main.see(page('Page one'), 20_000);
    const site = app.page((await main.until(() => shown(app, '/one'), 'the page')).label);
    await main.until(async () => await site.eval('document.querySelector("h1").textContent') === 'one', 'the page contents');
    // Websites must never get the app’s native commands.
    const attempt = await site.eval(`typeof window.__TAURI_INTERNALS__?.invoke === 'function' ? (window.__TAURI_INTERNALS__.invoke('workspace_list', { workspace: '/', path: '' }).then(() => { window.reached = 'yes'; }, () => { window.reached = 'refused'; }), 'asked') : 'no access'`);
    if (attempt === 'asked') assert.equal(await main.until(() => site.eval('window.reached'), 'an answer'), 'refused');
  });
  step('follows links, goes back and forward, and reloads', async ({ app, main }) => {
    const { label } = await shown(app, '/one'), site = app.page(label);
    await site.click({ role: 'link', name: 'Next' });
    await main.see(page('Page next'), 20_000);
    await main.until(async () => await main.value(address) === origin + '/next' || (await main.value(address)).endsWith('/next'), 'the new address');
    await main.click(button('Go back'));
    await main.see(page('Page one'), 20_000);
    await main.click(button('Go forward'));
    await main.see(page('Page next'), 20_000);
    const visits = await site.eval('window.visits');
    await main.click(button('Reload page'));
    await main.until(async () => await site.eval('window.visits') > visits, 'the reload', 20_000);
  });
  step('keeps several tabs and closes them', async ({ app, main }) => {
    await main.click(button('New browser tab'));
    await main.fill(home, origin + '/two');
    await main.press('Enter');
    await main.see(page('Page two'), 20_000);
    await main.click(page('Page next'));
    await main.until(async () => (await main.state(page('Page next'))).selected, 'the first tab');
    await main.click(button('Close Page two'));
    await main.gone(page('Page two'));
    await main.until(async () => (await opened(app)).length === 1, 'the closed page to be gone');
  });
  const loading = { css: '.browser-loading[data-loading=true]' };
  step('explains a page that cannot be reached, and opens it once it can', async ({ app, main }) => {
    // A project server that is not running yet.
    const late = createServer((request, response) => response.setHeader('content-type', 'text/html').end('<title>Started</title><h1>Started</h1>'));
    const port = await new Promise(resolve => late.listen(0, '127.0.0.1', () => resolve(late.address().port)));
    await new Promise(resolve => late.close(resolve));
    const url = nowhere = `http://localhost:${port}/shop`;
    await main.click(button('New browser tab'));
    await main.fill(home, url);
    await main.press('Enter');
    await main.gone(loading, 20_000);
    assert.equal(await main.value(address), url);
    const site = app.page((await main.until(async () => (await opened(app)).find(view => view.url === url), 'the page that failed')).label);
    await main.until(async () => await site.eval('document.visibilityState') === 'visible' && (await site.eval('document.body.innerText')).trim(), 'an explanation on the page');
    await new Promise(resolve => late.listen(port, '127.0.0.1', resolve));
    late.unref();
    await main.click(button('Reload page'));
    await main.see(page('Started'), 20_000);
    await main.gone(loading, 20_000);
    late.closeAllConnections(); late.close();
  });
  step('returns from a link that leads nowhere', async ({ app, main }) => {
    const site = app.page((await main.until(async () => (await opened(app)).find(({ url }) => url === nowhere), 'the page')).label);
    await main.fill(address, origin + '/start');
    await main.press('Enter');
    await main.see(page('Page start'), 20_000);
    await site.eval(`(location.href = '${nowhere}', {})`);
    await main.until(async () => await main.value(address) === nowhere, 'the failed address', 20_000);
    await main.gone(loading, 20_000);
    await main.click(button('Go back'));
    await main.see(page('Page start'), 20_000);
    await main.until(async () => await site.eval('document.querySelector("h1")?.textContent') === 'start', 'the page before');
  });
  step('stops loading when an address is a download', async ({ app, main }) => {
    await main.fill(address, origin + '/file');
    await main.press('Enter');
    await main.see('Downloads are not supported in the integrated browser yet.', 20_000);
    await main.gone(loading, 20_000);
    await main.see(page('Page start'));
    assert.equal(await main.value(address), origin + '/start');
    const site = app.page((await shown(app, '/start')).label);
    await main.until(async () => await site.eval('document.visibilityState') === 'visible', 'the page before');
  });
  step('shows a page before its slowest part has loaded', async ({ app, main }) => {
    await main.fill(address, origin + '/slow');
    await main.press('Enter');
    const site = app.page((await main.until(() => shown(app, '/slow'), 'the page')).label);
    await main.until(async () => await site.eval('document.visibilityState') === 'visible' && await site.eval('document.querySelector("h1")?.textContent') === 'slow', 'the page to be shown', 20_000);
    await main.see(loading);
    release();
    await main.gone(loading, 20_000);
    await main.click(button('Close Page slow'));
  });
  step('can retry a server that accepts a connection but sends no response', async ({ main }) => {
    await main.click(button('New browser tab'));
    await main.fill(home, origin + '/stalled');
    await main.press('Enter');
    await main.see(loading);
    await main.see('This page took too long to load. Reload to try again.', 40_000);
    assert.ok(stalled);
    await main.gone(loading);
    assert.equal(await main.value(address), origin + '/stalled');
    await main.click(button('Reload page'));
    await main.see(page('Page stalled'), 20_000);
    await main.gone(loading);
    await main.click(button('Close Page stalled'));
  });
  step('saves shortcuts and remembers visited pages', async ({ app, main }) => {
    await main.click(button('New browser tab'));
    // Quick pages may be listed by their host instead of their title.
    const visited = { role: 'region', name: 'Recently visited', text: /Page two|localhost/ };
    await main.see(visited);
    await main.click(button('Add shortcut'));
    await main.fill({ role: 'textbox', name: 'Name' }, 'My shop');
    await main.fill({ role: 'textbox', name: 'URL' }, origin + '/shop');
    await main.click(button('Add'));
    await main.see({ role: 'region', name: 'Website shortcuts', text: 'My shop' });
    await app.restart();
    await go(app, 'Browser');
    await main.see(visited, 20_000);
    await main.click({ css: '.browser-shortcut .browser-tile', text: 'My shop' });
    await main.see(page('Page shop'), 20_000);
    await main.click(button('New browser tab'));
    await main.click(button('View history'));
    await main.see({ role: 'region', name: 'History', text: origin + '/shop' });
  });
  step('clears the visited pages from the settings', async ({ app, main }) => {
    await go(app, 'Settings');
    await main.click({ ...button('Privacy & Data'), within: { role: 'navigation', name: 'Settings categories' } });
    await main.click(button('Clear activity'));
    await main.click(button('Confirm'));
    await go(app, 'Browser');
    await main.click(button('New browser tab'));
    await main.see('Pages you visit will appear here.');
  });
  step('never opens local files', async ({ app, main }) => {
    await main.fill(home, 'file:///etc/hosts');
    await main.press('Enter');
    await main.see({ css: '[aria-label="Browser"] [role=alert]' }, 20_000);
    assert.equal((await opened(app)).some(({ url }) => url.startsWith('file:')), false);
  });
});
