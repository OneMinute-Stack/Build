// One of Build's webviews. Every action waits until the control is ready.
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const dom = readFileSync(new URL('./dom.js', import.meta.url), 'utf8').trim();
export const patience = Number(process.env.BUILD_E2E_TIMEOUT) || (process.env.CI ? 20_000 : 8_000);
export const mod = process.platform === 'darwin' ? { metaKey: true } : { ctrlKey: true };

/** Retry until `check` returns something truthy, then return it. */
export async function until(check, what, timeout = patience) {
  const end = Date.now() + timeout;
  let problem;
  for (;;) {
    try { const value = await check(); if (value) return value; problem = undefined; }
    catch (error) { problem = error; }
    if (Date.now() > end) throw new Error(`Timed out after ${timeout / 1000} s waiting for ${what}.${problem ? ` Last problem: ${problem.message}` : ''}`);
    await sleep(60);
  }
}
const wanted = query => typeof query === 'string' ? { text: query } : query;
const plain = value => value instanceof RegExp ? { source: value.source, flags: value.flags } : Array.isArray(value) ? value.map(plain)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;
const shown = query => JSON.stringify(plain(query));

export class Page {
  constructor(app, label) { this.app = app; this.label = label; }
  /** Run an expression in the page. Results must be plain data. */
  async eval(expression) {
    const reply = await this.app.bridge.call('eval', { label: this.label, script: `(() => { try { return { value: (${expression}) }; } catch (error) { return { error: String(error) }; } })()` });
    if (reply?.error) throw new Error(reply.error);
    return reply?.value ?? null;
  }
  async once(action, query, extra = {}) {
    if (process.platform === 'win32' && action === 'type') {
      if (!await this.eval('document.activeElement && document.activeElement !== document.body')) throw new Error('Nothing is focused');
      return this.app.bridge.call('insertText', { label: this.label, text: extra.value });
    }
    const reply = await this.eval(`(${dom})(${JSON.stringify(plain({ action, query: query && wanted(query), ...extra }))})`);
    if (!reply) throw new Error('The page is loading.');
    if (reply.error) throw new Error(reply.error);
    return reply.value;
  }
  // Wrap the reply, so results such as 0 or null still count as done.
  async act(action, query, extra) {
    return (await until(async () => ({ value: await this.once(action, query, extra) }), `${action} ${shown(query ?? extra)}`)).value;
  }
  click(query, extra) { return this.act('click', query, extra); }
  /** Click as a person does. Websites may only open a tab after a real click, and Windows knows the difference. */
  async tap(query) {
    if (process.platform !== 'win32') return this.click(query);
    await this.act('box', query);
    return this.app.bridge.call('gesture', { label: this.label, script: `(${dom})(${JSON.stringify(plain({ action: 'click', query: wanted(query) }))})` });
  }
  doubleClick(query) { return this.act('click', query, { count: 2 }); }
  rightClick(query) { return this.act('menu', query); }
  hover(query) { return this.act('hover', query); }
  focus(query) { return this.act('focus', query); }
  fill(query, value) { return this.act('fill', query, { value }); }
  choose(query, value) { return this.act('select', query, { value }); }
  type(value) { return this.act('type', undefined, { value }); }
  press(key, modifiers, query) { return this.act('press', query, { key, modifiers }); }
  drop(query, content) { return this.act('drop', query, content); }
  text(query) { return this.act('text', query); }
  value(query) { return this.act('value', query); }
  state(query) { return this.act('state', query); }
  box(query) { return this.act('box', query); }
  attribute(query, name) { return this.act('attribute', query, { name }); }
  count(query) { return this.once('count', query); }
  texts(query) { return this.once('texts', query); }
  names(query) { return this.once('names', query); }
  outline() { return this.once('outline'); }
  async drag(query, [dx, dy], steps = 8) {
    const start = await this.act('down', query);
    for (let step = 1; step <= steps; step++) { await this.once('move', undefined, { x: start.x + dx * step / steps, y: start.y + dy * step / steps }); await sleep(16); }
    await this.once('up', undefined, { x: start.x + dx, y: start.y + dy });
  }
  see(query, timeout) { return until(() => this.count(query), `${shown(query)} to appear`, timeout); }
  gone(query, timeout) { return until(async () => !await this.count(query), `${shown(query)} to disappear`, timeout); }
  until(check, what, timeout) { return until(check, what, timeout); }
}
