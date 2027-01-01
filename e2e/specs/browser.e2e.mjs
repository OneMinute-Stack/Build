import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { go, journey } from '../lib/journey.mjs';
import { button } from '../lib/chat.mjs';
import { png } from '../lib/project.mjs';

const home = { role: 'textbox', name: 'Search the web or enter a URL' };
const address = { role: 'textbox', name: 'Search or enter a URL' };
const tabs = { role: 'tablist', name: 'Browser tabs' };
const page = title => ({ role: 'tab', name: title, exact: false, within: tabs });

journey('Browser', {}, step => {
  let origin, nowhere, release, deliver;
  let stalled = false;
  // Linux looks at the first 512 bytes of a file before it calls it a download.
  const start = 'first, '.repeat(100);
  // What a website with accounts does. The sign-in page reports back and closes itself.
  const site = {
    login: `<title>Shop sign-in</title><script>document.cookie = 'visitor=ada; max-age=86400'; localStorage.theme = 'dark'</script>`,
    account: `<title>Shop account</title><h1></h1><script>document.querySelector('h1').textContent = (localStorage.theme ?? 'no theme') + ', ' + (document.cookie || 'signed out')</script>`,
    app: `<title>Shop app</title><button onclick="popup = window.open('/consent', 'login', 'width=500,height=600')">Sign in</button>
      <button onclick="popup = window.open(''); setTimeout(() => { popup.location = '/consent' }, 200)">Sign in later</button>
      <a href="/linked" target="_blank">New tab</a><a href="/file" target="_blank">Get file</a><a href="mailto:ada@example.com" target="_blank">Write</a>
      <button onclick="setTimeout(() => { answer.textContent = confirm('Delete Ada?') ? 'deleted' : 'kept' })">Delete</button>
      <iframe srcdoc="<p>Card number</p>" onload="frame = contentDocument?.body?.textContent"></iframe>
      <h1 id="answer"></h1><script>addEventListener('message', event => { answer.textContent = event.data }); uninvited = window.open('/advert')</script>`,
    films: `<title>Shop films</title><a href="/film">Get film</a><a href="/film" target="_blank">Open film</a>`,
    consent: `<title>Shop consent</title><button onclick="opener.postMessage('Hello Ada', '*'); window.close()">Allow</button>`,
  };
  const agents = new Map();
  const server = createServer((request, response) => {
    agents.set(request.url, request.headers['user-agent']);
    if (site[request.url.slice(1)]) { response.setHeader('content-type', 'text/html').end(site[request.url.slice(1)]); return; }
    if (request.url === '/stalled' && !stalled) { stalled = true; return; }
    if (request.url === '/favicon.ico') { response.setHeader('content-type', 'image/png').end(png); return; }
    if (request.url === '/never.png') { release = () => response.setHeader('content-type', 'image/png').end(png); return; }
    if (request.url === '/film') {
      response.writeHead(200, { 'content-type': 'video/mp4', 'content-disposition': 'attachment; filename="film.mp4"' }).write(start);
      deliver = () => response.end('last');
      return;
    }
    const name = request.url.slice(1) || 'home';
    if (name === 'file') response.setHeader('content-disposition', 'attachment; filename="notes.html"');
    response.setHeader('content-type', 'text/html').end(`<title>Page ${name}</title><h1>${name}</h1><a href="/next">Next</a>${name === 'slow' ? '<img src="/never.png">' : ''}<script>window.visits = Number(sessionStorage.visits ?? 0) + 1; sessionStorage.visits = visits</script>`);
  });
  const opened = async app => (await app.webviews()).filter(({ label }) => label.startsWith('browser-'));
  const shown = async (app, path) => (await opened(app)).find(({ url }) => url === origin + path);
  /** Close a tab and wait for its page too, so that the next step counts the right pages. */
  const close = async (app, main, title, path) => {
    await main.click(button('Close ' + title));
    await main.until(async () => !await shown(app, path), 'the page to close');
  };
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
    await main.see('notes.html is in your Downloads folder.', 20_000);
    const saved = join(app.home, 'Downloads', 'notes.html');
    assert.match(readFileSync(saved, 'utf8'), /Page file/);
    // macOS checks downloaded programs before they first open, and needs this mark.
    if (process.platform === 'darwin') assert.match(execFileSync('xattr', ['-p', 'com.apple.quarantine', saved], { encoding: 'utf8' }), /^0[0-9a-f]{3};/);
    await main.click(button('Show in folder'));
    await main.until(async () => (await app.opened()).includes(saved), 'the folder to open');
    await main.click(button('Dismiss notes.html'));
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
  const go_to = async (main, path, title) => {
    await main.click(button('New browser tab'));
    await main.fill(home, origin + path);
    await main.press('Enter');
    await main.see(page(title), 20_000);
  };
  const heading = async (app, path) => app.page((await shown(app, path)).label).eval('document.querySelector("h1").textContent');
  step('tells websites which browser it is', async () => {
    // Without this, websites answer with pages for very old browsers.
    assert.match(agents.get('/one'), process.platform === 'win32' ? / Edg\/\d/ : / Version\/\d+(\.\d+)+ .*Safari\/\d/);
  });
  step('opens the tab that a website asks for, next to its own', async ({ app, main }) => {
    await go_to(main, '/app', 'Shop app');
    const site = app.page((await shown(app, '/app')).label);
    await site.tap({ role: 'link', name: 'New tab' });
    await main.see(page('Page linked'), 20_000);
    await main.until(async () => (await main.state(page('Page linked'))).selected, 'the new tab to be selected');
    const order = await main.texts({ role: 'tab', within: tabs });
    assert.equal(order.findIndex(name => name.includes('Page linked')), order.findIndex(name => name.includes('Shop app')) + 1);
    await main.click(button('Close Page linked'));
    await main.click(page('Shop app'));
  });
  step('blocks a tab that nobody asked for, and shows frames made by the page', async ({ app, main }) => {
    const site = app.page((await shown(app, '/app')).label);
    assert.equal(await site.eval('uninvited === null || uninvited.closed'), true);
    assert.equal(agents.has('/advert'), false);
    await main.until(() => site.eval('frame === "Card number"'), 'the frame');
  });
  for (const name of ['Sign in', 'Sign in later']) {
    step(`finishes “${name}” in a window that reports back and closes itself`, async ({ app, main }) => {
      const site = app.page((await shown(app, '/app')).label);
      await site.eval('(answer.textContent = "", popup = null, {})');
      await site.tap({ role: 'button', name });
      await main.see(page('Shop consent'), 20_000);
      await main.until(async () => (await main.state(page('Shop consent'))).selected, 'the sign-in tab to be selected');
      assert.equal(await site.eval('popup.closed'), false);
      await app.page((await main.until(() => shown(app, '/consent'), 'the sign-in page')).label).tap({ role: 'button', name: 'Allow' });
      await main.gone(page('Shop consent'), 20_000);
      await main.until(async () => await site.eval('answer.textContent') === 'Hello Ada', 'the answer of the sign-in');
      await main.until(() => site.eval('popup.closed'), 'the page to notice that it closed');
      await main.until(async () => (await main.state(page('Shop app'))).selected, 'the page behind it');
    });
  }
  step('notices when the user closes a sign-in window', async ({ app, main }) => {
    const site = app.page((await shown(app, '/app')).label);
    await site.tap({ role: 'button', name: 'Sign in' });
    await main.see(page('Shop consent'), 20_000);
    await close(app, main, 'Shop consent', '/consent');
    await main.until(() => site.eval('popup.closed'), 'the page to notice');
    await main.click(page('Shop app'));
  });
  step('leaves no empty tab behind a download, and keeps both files', async ({ app, main }) => {
    const before = (await opened(app)).length, site = app.page((await shown(app, '/app')).label);
    await site.tap({ role: 'link', name: 'Get file' });
    await main.see('notes (1).html is in your Downloads folder.', 20_000);
    assert.ok(existsSync(join(app.home, 'Downloads', 'notes (1).html')));
    await main.until(async () => (await opened(app)).length === before, 'the empty tab to close');
    await main.until(async () => (await main.state(page('Shop app'))).selected, 'the page with the link');
    await main.click(button('Dismiss notes (1).html'));
  });
  step('finishes a download whose tab was closed', async ({ app, main }) => {
    const before = (await opened(app)).length;
    await go_to(main, '/films', 'Shop films');
    await app.page((await shown(app, '/films')).label).tap({ role: 'link', name: 'Get film' });
    await main.see('Downloading film.mp4…', 20_000);
    await main.click(button('Close Shop films'));
    await main.gone(page('Shop films'));
    deliver();
    await main.see('film.mp4 is in your Downloads folder.', 20_000);
    assert.equal(readFileSync(join(app.home, 'Downloads', 'film.mp4'), 'utf8'), start + 'last');
    await main.until(async () => (await opened(app)).length === before, 'the page to close too');
    await main.click(button('Dismiss film.mp4'));
    await main.click(page('Shop app'));
  });
  step('finishes a long download that opened its own tab', async ({ app, main }) => {
    await go_to(main, '/films', 'Shop films');
    const before = (await opened(app)).length;
    await app.page((await shown(app, '/films')).label).tap({ role: 'link', name: 'Open film' });
    await main.see('Downloading film (1).mp4…', 20_000);
    // Windows closes this tab by itself in the meantime.
    await new Promise(resolve => setTimeout(resolve, 2000));
    await main.see('Downloading film (1).mp4…');
    deliver();
    await main.see('film (1).mp4 is in your Downloads folder.', 20_000);
    assert.equal(readFileSync(join(app.home, 'Downloads', 'film (1).mp4'), 'utf8'), start + 'last');
    await main.until(async () => (await opened(app)).length === before, 'the empty tab to close');
    await main.click(button('Dismiss film (1).mp4'));
    await close(app, main, 'Shop films', '/films');
    await main.click(page('Shop app'));
  });
  step('asks before a link opens the email app', async ({ app, main }) => {
    const before = (await opened(app)).length, site = app.page((await shown(app, '/app')).label);
    for (const answer of [false, true]) {
      await site.tap({ role: 'link', name: 'Write' });
      await app.answer('confirm', answer, shown => assert.match(shown.message, /^localhost wants to write an email to ada@example\.com\.$/));
    }
    await main.until(async () => (await app.opened()).includes('mailto:ada@example.com'), 'the email app');
    assert.equal((await app.opened()).filter(address => address.startsWith('mailto:')).length, 1);
    assert.equal((await opened(app)).length, before);
  });
  // The other systems show these questions themselves.
  step('shows the questions of a page', async ({ app, main }) => {
    const site = app.page((await shown(app, '/app')).label);
    for (const [answer, result] of [[false, 'kept'], [true, 'deleted']]) {
      await site.tap({ role: 'button', name: 'Delete' });
      await app.answer('confirm', answer, shown => { assert.equal(shown.title, 'localhost says'); assert.equal(shown.message, 'Delete Ada?'); });
      await main.until(async () => await site.eval('answer.textContent') === result, 'the page to continue');
    }
    await main.click(button('Close Shop app'));
  }, { skip: process.platform !== 'darwin' });
  step('keeps sign-ins for all tabs, also after a restart', async ({ app, main }) => {
    await go_to(main, '/login', 'Shop sign-in');
    await go_to(main, '/account', 'Shop account');
    await main.until(async () => await heading(app, '/account') === 'dark, visitor=ada', 'the shared sign-in');
    // Websites are saved shortly after they change something, as in other browsers.
    await new Promise(resolve => setTimeout(resolve, 1500));
    await app.restart();
    await go(app, 'Browser');
    await main.fill(home, origin + '/account');
    await main.press('Enter');
    await main.see(page('Shop account'), 20_000);
    await main.until(async () => await heading(app, '/account') === 'dark, visitor=ada', 'the sign-in from before');
  });
  const clearWebsites = async (app, main) => {
    await go(app, 'Settings');
    await main.click({ ...button('Privacy & Data'), within: { role: 'navigation', name: 'Settings categories' } });
    await main.click(button('Clear website data'));
    await main.click(button('Confirm'));
    await main.see({ role: 'status', text: 'Done' }, 20_000);
    await go(app, 'Browser');
  };
  step('signs out of every website from the settings, with and without open tabs', async ({ app, main }) => {
    await clearWebsites(app, main);
    await main.until(async () => await heading(app, '/account') === 'no theme, signed out', 'the open page to be signed out', 20_000);
    await go_to(main, '/login', 'Shop sign-in');
    await main.click(button('Close Shop sign-in'));
    await main.click(button('Close Shop account'));
    await main.until(async () => !(await opened(app)).length, 'all pages to close');
    await clearWebsites(app, main);
    assert.deepEqual(await opened(app), []);
    await go_to(main, '/account', 'Shop account');
    assert.equal(await heading(app, '/account'), 'no theme, signed out');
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
