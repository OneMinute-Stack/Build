// Starts a throwaway copy of Build: own identity, home folder, agents and network.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBridge } from './bridge.mjs';
import { executable, reports } from './paths.mjs';
import { Page, until, patience } from './page.mjs';
import { startServices } from './services.mjs';
import { saveStartup } from './startup.mjs';
import { installAgents } from '../agents/install.mjs';

export async function launch(options = {}) {
  const run = randomBytes(6).toString('hex');
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'build-e2e-')));
  const home = join(directory, 'home');
  await mkdir(join(home, 'Documents'), { recursive: true });
  const identifier = 'com.oneminutestack.build.e2e.' + run;
  const data = process.platform === 'win32' ? join(directory, 'data')
    : process.platform === 'darwin' ? join(home, 'Library', 'Application Support', identifier) : join(home, '.local', 'share', identifier);
  if (process.platform === 'win32') {
    for (const folder of ['Local', 'Roaming']) await mkdir(join(home, 'AppData', folder), { recursive: true });
  }
  const services = await startServices();
  const agents = await installAgents(directory, data, options, services);
  const app = new App({ run, directory, home, data, services, agents, options });
  try { await app.start(); } catch (error) { await app.dispose(); throw error; }
  return app;
}

// Several copies run at once, and the user may be working next to them. A window
// that is covered or loses the keyboard must behave as if it were in front.
const attentive = `(Object.defineProperty(document, 'hidden', { get: () => false }), Object.defineProperty(document, 'visibilityState', { get: () => 'visible' }),
  document.hasFocus = () => true, addEventListener('blur', event => { if (event.target === window || event.target === document.activeElement) event.stopImmediatePropagation(); }, true), {})`;

class App {
  constructor(parts) { Object.assign(this, parts); this.log = ''; this.main = this.page('main'); }

  environment() {
    const { home, directory } = this;
    const git = { GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
    const token = this.token = randomBytes(24).toString('hex');
    // Only what the app needs. Real agent settings and keys must not leak in.
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|OPENAI|CODEX|BUILD_|GIT_|NODE_|npm_|NVM_|PNPM_HOME|WEBVIEW2_USER_DATA_FOLDER)/i.test(name)));
    return {
      ...inherited, ...git,
      ...(process.platform === 'win32' ? {
        HOME: home, USERPROFILE: home,
        APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
      } : {
        HOME: home, CFFIXED_USER_HOME: home, XDG_DATA_HOME: join(home, '.local', 'share'), XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
        SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      }),
      BUILD_E2E_RUN: this.run, BUILD_E2E_DIR: directory, BUILD_E2E_TOKEN: token, BUILD_BACKEND_URL: this.services.backend,
      // Anything that is not local ends at a proxy that refuses and records it.
      HTTP_PROXY: this.services.proxy, HTTPS_PROXY: this.services.proxy, http_proxy: this.services.proxy, https_proxy: this.services.proxy,
      // Node and Java only follow a proxy when told to.
      NODE_USE_ENV_PROXY: '1', JAVA_TOOL_OPTIONS: ['http', 'https'].flatMap(name => [`-D${name}.proxyHost=127.0.0.1`, `-D${name}.proxyPort=${new URL(this.services.proxy).port}`]).join(' '),
      NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1',
      // Keep drawing windows that others cover. The other names are what Tauri turns off itself.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding',
      WEBKIT_DISABLE_DMABUF_RENDERER: '1', LIBGL_ALWAYS_SOFTWARE: '1',
      ...this.options.env,
    };
  }

  async start() {
    const ready = join(this.directory, 'bridge.json');
    await rm(ready, { force: true });
    const started = Date.now(), stages = [], responses = [];
    let startupLog = "";
    const stage = name => stages.push(`${name} +${Date.now() - started}ms`);
    const child = this.child = spawn(executable, [], { cwd: this.home, env: this.environment(), stdio: ['ignore', 'pipe', 'pipe'] });
    stage('spawn');
    this.exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { this.log = (this.log + chunk).slice(-20_000); if (startupLog !== null) startupLog = (startupLog + chunk).slice(-20_000); });
    try {
      await until(() => {
        if (child.exitCode !== null) throw new Error('Build exited while starting:\n' + this.log);
        return existsSync(ready);
      }, 'Build to start', Math.max(patience, 30_000));
      stage('listening');
      this.bridge = await openBridge(JSON.parse(readFileSync(ready, 'utf8')).port, this.token);
      stage('connected');
      await until(async () => {
        const sent = Date.now();
        try {
          const count = await this.main.once('count', { css: '#root > *' });
          responses.push({ sent: sent - started, took: Date.now() - sent, count });
          return count;
        } catch (error) {
          responses.push({ sent: sent - started, took: Date.now() - sent, error: error.message });
          throw error;
        }
      }, 'the first screen', Math.max(patience, 30_000));
      stage('first screen');
      if (process.platform === 'win32') await this.bridge.call('focusEmulation', { label: 'main' });
      await this.main.eval(attentive);
      if (process.platform === 'win32' && process.env.GITHUB_ACTIONS) console.log(`[startup pid=${child.pid}] ${stages.join(', ')}`);
    } catch (error) {
      stage('failed');
      const folder = await saveStartup(this, started, stages).catch(() => null);
      if (folder) error.message += `\nStartup logs: ${folder}`;
      throw error;
    } finally {
      const events = startupLog.split(/\r?\n/).filter(line => line.startsWith('[startup'));
      startupLog = null;
      await mkdir(reports, {recursive: true});
      const diagnostics = { started, pid: child.pid, run: this.run, stages, events, responses };
      await writeFile(join(reports, 'timeline-' + started + '-' + child.pid + '.json'), JSON.stringify(diagnostics));
    }
  }

  page(label) { return new Page(this, label); }
  webviews() { return this.bridge.call('webviews'); }
  windows() { return this.bridge.call('windows'); }
  /** Run a menu command, as its keyboard shortcut does. */
  shortcut(action, label = 'main') { return this.bridge.call('shortcut', { action, label }); }
  resize(width, height, label = 'main') { return this.bridge.call('resize', { width, height, label }); }

  /** Wait for a native dialog, check what it says, and answer it. */
  async answer(kind, value, check = () => {}) {
    const dialog = await until(async () => (await this.bridge.call('system')).dialogs.find(dialog => dialog.kind === kind), `a native ${kind} dialog`);
    check(dialog);
    await this.bridge.call('answer', { id: dialog.id, value });
    return dialog;
  }
  opened() { return this.bridge.call('system').then(system => system.opened); }
  /** Ask the app itself to do something, as its interface does. */
  async invoke(command, args = {}) {
    const key = '__e2e' + randomBytes(4).toString('hex');
    await this.main.eval(`(window.${key} = {}, window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}).then(value => { window.${key} = { done: true, value }; }, error => { window.${key} = { done: true, error: String(error) }; }), {})`);
    const reply = await until(async () => { const state = await this.main.eval(`window.${key}`); return state?.done && state; }, command, 60_000);
    if (reply.error) throw new Error(reply.error);
    return reply.value ?? null;
  }

  async quit() {
    await this.bridge.call('quit').catch(() => {});
    const result = await Promise.race([this.exited, new Promise(resolve => setTimeout(resolve, 15_000).unref())]);
    if (!result) throw new Error('Build did not quit within 15 seconds.');
    return result;
  }
  /** Quit and start again. `between` runs while no copy is open. */
  async restart(between) { await this.quit(); this.bridge.close(); await between?.(); await this.start(); }
  /** Stop without a chance to save anything, then start again. */
  async crash() { this.child.kill('SIGKILL'); await this.exited; this.bridge.close(); await this.start(); }

  /** Command lines of everything this run started that is still alive. */
  processes() { return strays(this.directory, this.data).map(({ command }) => command); }

  /** Keep evidence of a failure: a screenshot, the page outline and the logs. */
  async evidence(name) {
    const folder = join(reports, name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 90));
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'app.log'), this.log + '\n' + this.agents.log());
    for (const view of await this.webviews().catch(() => [])) {
      const label = view.label.replace(/[^\w-]/g, '_');
      await writeFile(join(folder, label + '.txt'), `${view.url}\n\n${await this.page(view.label).outline().catch(error => error.message)}`);
      const image = await this.bridge.call('screenshot', { label: view.label }).catch(() => null);
      if (image) await writeFile(join(folder, label + '.png'), Buffer.from(image.split(',')[1], 'base64'));
    }
    return folder;
  }

  async dispose() {
    this.bridge?.close();
    if (this.child && this.child.exitCode === null) { this.child.kill('SIGKILL'); await this.exited; }
    await this.services.close();
    stopStrays(this.directory, this.data);
    for (const path of [this.directory, this.data]) await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}

// Agent workers outlive the app on purpose. Stop the ones belonging to this run.
function stopStrays(...folders) {
  for (const { pid } of strays(...folders)) try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
}
function strays(...folders) {
  if (process.platform === 'win32') {
    // A path inside a JSON argument has double backslashes.
    const filter = folders.flatMap(folder => [folder, folder.replaceAll('\\', '\\\\')]).map(folder => `$_.CommandLine -like '*${folder.replaceAll("'", "''")}*'`).join(' -or ');
    try {
      const list = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (${filter}) } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      return list.split(/\r?\n/).flatMap(line => { const match = /^(\d+) (.*)$/.exec(line); return match ? [{ pid: Number(match[1]), command: match[2] }] : []; });
    } catch { return []; }
  }
  return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').flatMap(line => {
    const match = /^\s*(\d+) (.*)$/.exec(line);
    return match && Number(match[1]) !== process.pid && folders.some(folder => match[2].includes(folder)) ? [{ pid: Number(match[1]), command: match[2] }] : [];
  });
}
