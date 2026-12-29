// The real Codex and Claude Code in a test copy of Build: node e2e/run.mjs --live
// Checks everything up to the account, and a first message whose answer comes from
// this computer. No account is used, so a person still has to finish one sign-in
// per provider before a release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { approval, idle, pickModel, said, send, showChat } from '../lib/chat.mjs';
import { copied, journey, openProject, prepare, watch } from '../lib/journey.mjs';
import { createProject } from '../lib/project.mjs';
import { exe, root } from '../lib/paths.mjs';
import { canSandbox } from '../../scripts/agents/claude-coding.mjs';

const windows = process.platform === 'win32', slow = { timeout: 15 * 60_000 }, minutes = 60_000;
const button = name => ({ role: 'button', name });
const pins = JSON.parse(readFileSync(join(root, 'scripts', 'agents', 'providers.json'), 'utf8'));
// These programs have to reach their vendors. `BROWSER` keeps Claude Code from opening a page.
const env = { BROWSER: 'true', NODE_USE_ENV_PROXY: undefined, ...Object.fromEntries(['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].map(name => [name, undefined])) };
const fresh = { connected: [], installed: [], project: false, env };
// GitHub starts this from PowerShell 7, whose modules do not work in the one that Windows includes.
const powershell = (command, { env = process.env, ...options } = {}) => execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference = 'Stop'; ${command}`],
  { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.fromEntries(Object.entries(env).filter(([name, value]) => value !== undefined && !/^PSModulePath$/i.test(name))), ...options }).trim();

const providers = app => readdirSync(join(app.data, 'providers'));
const running = app => app.processes().filter(command => /[\\/]providers[\\/]|run-attached|install-provider|auth login|app-server/.test(command));
const nothingRuns = (main, app) => main.until(() => { const left = running(app); if (left.length) throw new Error('Still running: ' + left.join(' | ')); return true; }, 'everything to stop', 20_000);
const waits = (main, name) => main.see(`Finish signing in to ${name} in your browser`, 14 * minutes);
/** Console programs own a window on the user's screen only when Build made a mistake. */
function noConsoleWindows() {
  if (!windows) return;
  const names = powershell("Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.ProcessName + ' ' + $_.MainWindowTitle }").split(/\r?\n/);
  assert.deepEqual(names.filter(name => /^(codex|claude|build-node|node|git|tar)\b|providers[\\/]/i.test(name)), []);
}
function signedBy(program, vendor) {
  if (process.platform === 'linux') return;
  const signer = windows ? powershell(`$s = Get-AuthenticodeSignature -LiteralPath '${program}'; "$($s.Status) $($s.SignerCertificate.Subject)"`)
    : (execFileSync('codesign', ['--verify', '--strict', program]), 'Valid ' + execFileSync('sh', ['-c', 'codesign -dvv "$0" 2>&1', program], { encoding: 'utf8' }));
  console.log(program.split(/[\\/]/).at(-1), signer.split('\n').find(line => /Authority|Valid/.test(line)));
  assert.match(signer, new RegExp(`^Valid[^]*${vendor}`, 'i'));
}
async function start({ app, main }) {
  // Without this file, Build uses the pins that it ships with.
  rmSync(join(app.directory, 'packages.json'));
  await watch(app);
  for (let i = 0; i < 2; i++) await main.click(button('Continue'));
}

journey('Real providers', fresh, step => {
  step('installs the official Codex and Claude Code', async ({ app, main }) => {
    await start({ app, main });
    const started = Date.now(), seen = new Set();
    await main.click(button('Connect Claude Code'));
    await main.click(button('Connect Codex'));
    const watching = setInterval(async () => { for (const text of await main.texts({ css: '.sign-in-status strong, .sign-in-status > p' }).catch(() => [])) if (!seen.has(text)) { seen.add(text); console.log(((Date.now() - started) / 1000).toFixed(1) + ' s', text); } }, 200);
    try { await waits(main, 'Claude Code'); await waits(main, 'Codex'); } finally { clearInterval(watching); }
    const folders = providers(app).filter(name => !name.startsWith('.'));
    assert.deepEqual(folders.map(name => name.split('-').slice(0, 2).join('-')).sort(), [`claude-${pins.claude.version}`, `codex-${pins.codex.version}`]);
    assert.deepEqual(providers(app).filter(name => /^\.(install|download)/.test(name)), []);
    const find = name => readdirSync(join(app.data, 'providers'), { recursive: true }).find(path => new RegExp(`(^|[\\\\/])${name}${exe.replace('.', '\\.')}$`).test(path));
    signedBy(join(app.data, 'providers', find('claude')), 'Anthropic');
    signedBy(join(app.data, 'providers', find('codex')), 'OpenAI');
    noConsoleWindows();
  }, slow);
  step('stops Codex when the sign-in is declined in the browser', async ({ app, main }) => {
    const page = new URL((await app.opened()).at(-1)), back = page.searchParams.get('redirect_uri');
    assert.equal(page.host, 'auth.openai.com');
    await fetch(`${back}?error=access_denied&state=${page.searchParams.get('state')}`);
    await main.see({ role: 'alert', text: 'The ChatGPT sign-in was declined' }, 20_000);
    await main.until(() => !running(app).some(command => /app-server/.test(command)), 'Codex to stop', 20_000);
  });
  step('hands the copied link and a code to Claude Code', async ({ app, main }) => {
    await main.click(button('Copy link'));
    assert.match(await copied(app), /^https:\/\/([\w-]+\.)*(claude\.ai|claude\.com|anthropic\.com)\//);
    await main.fill({ role: 'textbox', name: 'Code from the sign-in page' }, 'not-a-real#code');
    await main.click(button('Finish'));
    await main.see({ role: 'alert', text: 'Claude Code didn’t accept the code' }, 60_000);
    await nothingRuns(main, app);
  });
  step('leaves nothing running after Cancel, a crash or quitting, and installs only once', async ({ app, main }) => {
    const connect = async () => {
      for (const command of ['claude_login', 'codex_login']) await app.invoke(command);
      for (const command of ['claude_auth_status', 'codex_auth_status']) await main.until(async () => { const { progress } = await app.invoke(command); assert.notEqual(progress?.step, 'downloading'); return progress?.step === 'browser'; }, command, minutes);
      noConsoleWindows();
    };
    await connect();
    for (const command of ['claude_cancel_login', 'codex_cancel_login']) await app.invoke(command);
    await nothingRuns(main, app);
    await connect();
    await app.crash();
    await nothingRuns(main, app);
    await connect();
    await app.restart(() => nothingRuns(main, app));
  }, slow);
});

// Plays the model for the real Claude Code: runs one command, then answers.
let requestedModel;
const model = createServer((request, response) => {
  let text = '';
  request.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => {
    const { messages, tools = [], model } = text.startsWith('{') ? JSON.parse(text) : {};
    if (!messages || !/\/messages(\?|$)/.test(request.url)) return response.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[],"input_tokens":1}');
    if (messages.some(message => JSON.stringify(message).includes('Make a folder'))) requestedModel = model;
    const shell = tools.find(({ name }) => name === 'Bash') ?? tools.find(({ name }) => name === 'PowerShell');
    const runs = shell && /Make a folder/.test(text) && !/tool_result/.test(text);
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    event('message_start', { message: { id: 'msg_e2e', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    event('content_block_start', { index: 0, content_block: runs ? { type: 'tool_use', id: 'toolu_e2e', name: shell.name, input: {} } : { type: 'text', text: '' } });
    event('content_block_delta', { index: 0, delta: runs ? { type: 'input_json_delta', partial_json: '{"command":"mkdir made-by-claude"}' } : { type: 'text_delta', text: 'Real Claude Code answered.' } });
    event('content_block_stop', { index: 0 });
    event('message_delta', { delta: { stop_reason: runs ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    event('message_stop', {});
    response.end();
  });
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
model.unref();

journey('A first message with the real Claude Code', { ...fresh, env: { ...env, ANTHROPIC_API_KEY: 'e2e', ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.address().port}` } }, (step, world) => {
  step('starts Claude and runs a command in the project', async ({ app, main }) => {
    await start({ app, main });
    await main.click(button('Connect Claude Code'));
    await waits(main, 'Claude Code');
    await app.invoke('claude_cancel_login');
    await app.restart();
    await prepare(app);
    const project = world.project = await createProject(world.documents);
    await openProject(app, project);
    await showChat(main);
    await pickModel(main, /^Opus 5\.6$/);
    await send(main, 'Make a folder');
    // Without a sandbox, as on Windows and many Linux systems, it asks first.
    if (!canSandbox()) await main.click({ ...button('Allow once'), within: approval });
    await main.see(said('Real Claude Code answered.'), 60_000);
    await idle(main);
    assert.equal(requestedModel, 'claude-opus-5-6');
    assert.ok(readdirSync(project.path).includes('made-by-claude'));
    noConsoleWindows();
  }, slow);
});

// The vendors' installers change the PATH of the whole computer, so this runs only on a throwaway one.
journey('Providers installed by their vendors', fresh, step => {
  const skip = !(windows && process.env.GITHUB_ACTIONS) && 'needs a throwaway Windows computer';
  step('uses them and downloads nothing', async ({ app, main }) => {
    const own = { env: { ...app.environment(), CODEX_NON_INTERACTIVE: '1' }, cwd: app.home };
    const said = ['https://claude.ai/install.ps1', 'https://chatgpt.com/codex/install.ps1'].map(script => powershell(`irm ${script} | iex`, own)).join('\n');
    await start({ app, main });
    await main.click(button('Connect Claude Code'));
    await main.click(button('Connect Codex'));
    await waits(main, 'Claude Code');
    await waits(main, 'Codex');
    assert.deepEqual(providers(app).filter(name => !name.startsWith('.')), [], 'Build installed its own copy. The installers said:\n' + said);
    for (const name of ['claude', 'codex']) console.log(name, readFileSync(join(app.data, 'providers', `.${name}.path`), 'utf8').replace(app.home, '~'));
    noConsoleWindows();
  }, { ...slow, skip });
});
