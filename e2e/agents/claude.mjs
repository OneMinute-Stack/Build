// A scripted Claude Code. Build's real bridge and the real Agent SDK talk to
// it, so everything except the model itself is under test.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { account, note, play, reply, setAccount, words } from './play.mjs';

const args = process.argv.slice(2);
const option = name => { const at = args.findIndex(arg => arg === name || arg.startsWith(name + '=')); return at < 0 ? undefined : args[at] === name ? args[at + 1] : args[at].slice(name.length + 1); };
const levels = ['low', 'medium', 'high'];
const old = account('claude').oldExecutable;
const legacy = old && (process.env.BUILD_CLAUDE_EXECUTABLE ?? old) === old;
const version = legacy ? '2.1.332' : '2.1.358';
const opus = legacy ? 'claude-opus-5-5' : 'claude-opus-5-6';
const models = [
  { value: 'default', resolvedModel: opus, displayName: 'Default (recommended)', description: 'Large test model', supportsEffort: true, supportedEffortLevels: levels, supportsFastMode: true },
  { value: 'opus', resolvedModel: opus, displayName: 'Opus', description: 'Large test model', supportsEffort: true, supportedEffortLevels: levels, supportsFastMode: true },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6', description: 'Everyday test model', supportsEffort: true, supportedEffortLevels: levels },
];

if (args[0] === '--version') {
  console.log(`${account('claude').version ?? version} (Claude Code)`);
  process.exit(0);
}

if (args[0] === 'auth') {
  if (args[1] === 'status') {
    const { connected, broken, hangs } = account('claude');
    if (broken) { console.log('Segmentation fault'); process.exit(1); }
    if (hangs) await new Promise(() => setInterval(() => {}, 1000));
    console.log(JSON.stringify(connected ? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'claude@example.com', subscriptionType: 'max' } : { loggedIn: false, authMethod: 'none' }));
    process.exit(connected ? 0 : 1);
  }
  if (args[1] === 'logout') setAccount('claude', { connected: false });
  if (args[1] === 'login') {
    note('claude', 'login', {});
    // Like the real one: a wrong code ends the sign-in, half a code only gets a complaint.
    console.log(`If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?e2e=${process.pid}`);
    createInterface({ input: process.stdin }).on('line', code => {
      note('claude', 'code', { code });
      if (code === `good#${process.pid}`) setAccount('claude', { connected: true });
      else if (code.includes('#')) process.exit(1);
    });
    while (!account('claude').connected) {
      if (account('claude').declined) process.exit(1);
      // On Windows this runs below the native stand-in, which Build stops.
      if (process.platform === 'win32') try { process.kill(process.ppid, 0); } catch { process.exit(1); }
      await sleep(50);
    }
  }
  process.exit(0);
}

const cwd = process.cwd(), session = option('--resume') ?? option('--session-id') ?? randomUUID();
const saved = !args.includes('--no-session-persistence');
const transcript = join(process.env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), session + '.jsonl');
const model = models.find(({ value }) => value === (option('--model') ?? 'default')) ?? models.find(({ resolvedModel }) => resolvedModel === option('--model')) ?? models[0];
let parent = saved && existsSync(transcript) ? readFileSync(transcript, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ type }) => type === 'user' || type === 'assistant').at(-1)?.uuid ?? null : null;
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const emit = message => send({ parent_tool_use_id: null, session_id: session, uuid: randomUUID(), ...message });

function persist(type, uuid, message) {
  if (!saved) return;
  mkdirSync(join(transcript, '..'), { recursive: true });
  appendFileSync(transcript, JSON.stringify({ parentUuid: parent, isSidechain: false, userType: 'external', cwd, sessionId: session, version, gitBranch: '', type, message, uuid, timestamp: new Date().toISOString() }) + '\n');
  parent = uuid;
}

let sequence = 0, initialized = {}, abort = new AbortController(), playing;
const waiting = new Map();
const control = request => new Promise((resolve, reject) => {
  const id = 'cli-' + ++sequence;
  waiting.set(id, { resolve, reject });
  send({ type: 'control_request', request_id: id, request });
});
let mcp;
async function buildTool(name, input) {
  const message = (method, params, id) => control({ subtype: 'mcp_message', server_name: 'build', message: { jsonrpc: '2.0', method, params, ...(id && { id }) } });
  mcp ??= message('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } }, 1).then(() => message('notifications/initialized', {}));
  await mcp;
  const { mcp_response: reply } = await message('tools/call', { name, arguments: input }, ++sequence + 100);
  return reply.error ? { isError: true, content: [{ type: 'text', text: reply.error.message }] } : reply.result;
}

const usage = { input_tokens: 900, output_tokens: 210, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 };
function assistant(content) {
  const uuid = randomUUID(), message = { id: 'msg_' + uuid, type: 'message', role: 'assistant', model: model.resolvedModel, content, stop_reason: null, usage };
  emit({ type: 'assistant', uuid, message }); persist('assistant', uuid, message);
}
function toolResult(id, content, failed) {
  const uuid = randomUUID(), message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: !!failed }] };
  emit({ type: 'user', uuid, message }); persist('user', uuid, message);
}
const event = value => emit({ type: 'stream_event', event: value });
const mode = () => option('--permission-mode') ?? 'default';
// Like the real one, it offers to accept edits for protected files too, but then says why it asks.
const offer = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }];
async function allowed(tool, input, id, ask) {
  const guarded = /[\\/]\.git[\\/]/.test(input.file_path ?? '');
  if (!ask || mode() === 'bypassPermissions' || (mode() === 'acceptEdits' && tool !== 'Bash' && !guarded)) return true;
  const reply = await control({ subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: id,
    ...(input.file_path && { permission_suggestions: offer }), ...(guarded && { decision_reason: input.file_path + ' is a sensitive file.' }) });
  abort.signal.throwIfAborted();
  return reply.behavior === 'allow' && reply;
}
const tasks = [];
const actor = {
  async say(text) {
    event({ type: 'message_start', message: { id: 'msg', role: 'assistant', content: [] } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (const delta of words(text)) event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta } });
    event({ type: 'content_block_stop', index: 0 }); event({ type: 'message_stop' });
    assistant([{ type: 'text', text }]);
  },
  async think(text) { assistant([{ type: 'thinking', thinking: text, signature: 'e2e' }]); },
  async run({ command, output, exit, ask }) {
    const id = 'toolu_' + randomUUID(), input = { command, description: 'Run ' + command };
    assistant([{ type: 'tool_use', id, name: 'Bash', input }]);
    const ok = !!await allowed('Bash', input, id, ask);
    toolResult(id, ok ? output : 'Declined by the user.', !ok || exit);
    return ok;
  },
  serve({ id, command }) {
    tasks.push({ task_id: id, task_type: 'local_bash', description: command });
    emit({ type: 'system', subtype: 'background_tasks_changed', tasks });
  },
  async edit({ path, before, after, ask, write }) {
    const id = 'toolu_' + randomUUID(), tool = before ? 'Edit' : 'Write';
    const input = before ? { file_path: path, old_string: before, new_string: after } : { file_path: path, content: after };
    assistant([{ type: 'tool_use', id, name: tool, input }]);
    const ok = !!await allowed(tool, input, id, ask);
    if (ok) write();
    toolResult(id, ok ? 'The file was updated.' : 'Declined by the user.', !ok);
    return ok;
  },
  async tool(name, input) {
    const id = 'toolu_' + randomUUID();
    assistant([{ type: 'tool_use', id, name: 'mcp__build__' + name, input }]);
    const { content, isError } = await buildTool(name, input);
    toolResult(id, content.map(part => part.type === 'image' ? { type: 'text', text: '[image]' } : part), isError);
    return { success: !isError, text: content.map(part => part.text ?? '').join('\n'), images: content.filter(part => part.type === 'image').map(part => part.data.length) };
  },
  async ask(question, options) {
    const id = 'toolu_' + randomUUID(), input = { questions: [{ question, header: 'Choice', multiSelect: false, options: options.map(label => ({ label, description: '' })) }] };
    assistant([{ type: 'tool_use', id, name: 'AskUserQuestion', input }]);
    const reply = await allowed('AskUserQuestion', input, id, true);
    const answer = reply?.updatedInput?.answers?.[question] ?? '';
    toolResult(id, 'Answered: ' + answer);
    return answer;
  },
};

const queue = [];
function received(message) {
  const content = message.message.content, uuid = message.uuid ?? randomUUID();
  const prompt = typeof content === 'string' ? content : content.map(part => part.text ?? '').join('\n').trim();
  persist('user', uuid, message.message);
  queue.push({ uuid, prompt });
  note('claude', playing ? 'steer' : 'turn', { session, executable: process.env.BUILD_CLAUDE_EXECUTABLE, model: model.value, effort: option('--effort'), mode: mode(), tools: initialized.sdkMcpServers, append: initialized.appendSystemPrompt, system: initialized.systemPrompt, prompt });
  playing ??= work().finally(() => { playing = undefined; if (ended) process.exit(0); });
}
async function work() {
  abort = new AbortController();
  emit({ type: 'system', subtype: 'init', cwd, model: model.resolvedModel, tools: [], mcp_servers: [], permissionMode: mode(), apiKeySource: 'none', slash_commands: [], output_style: 'default', skills: [], plugins: [], claude_code_version: version });
  const { sandbox } = JSON.parse(option('--settings') ?? '{}');
  const missing = { win32: ['the Windows sandbox'], linux: ['bwrap', 'socat'].filter(name => !process.env.PATH.split(delimiter).some(folder => existsSync(join(folder, name)))) }[process.platform];
  if (missing?.length && sandbox?.enabled && sandbox.failIfUnavailable !== false) {
    emit({ type: 'result', subtype: 'error_during_execution', is_error: true, usage, modelUsage: {}, permission_denials: [], errors: ['Sandbox required but unavailable: ' + missing.join(', ')] });
    process.exit(1);
  }
  const ids = [];
  let text = '', error;
  const speaking = { ...actor, say: value => { text = value; return actor.say(value); } };
  try {
    while (queue.length) {
      const { uuid, prompt } = queue.shift();
      ids.push(uuid);
      if (prompt === '/usage') { emit({ type: 'assistant', message: { role: 'assistant', model: model.resolvedModel, content: [] }, usage_report: { rate_limits: { limits: [{ kind: 'session', percent: 18, resets_at: new Date(Date.now() + 36e5).toISOString() }, { kind: 'weekly_all', percent: 33, resets_at: new Date(Date.now() + 864e5).toISOString() }] } } }); continue; }
      if (process.env.BUILD_ROUTE_MODEL) {
        const summarizing = /summary and nothing else/.test(JSON.stringify([args, initialized]));
        note('claude', summarizing ? 'summarize' : 'route', { prompt });
        const { route, summary } = await reply();
        text = summarizing ? summary : JSON.stringify(route);
        assistant([{ type: 'text', text }]);
        continue;
      }
      await play('claude', prompt, cwd, speaking, abort.signal);
    }
  } catch (cause) { error = cause; queue.length = 0; }
  const common = { type: 'result', duration_ms: 5, duration_api_ms: 5, num_turns: 1, total_cost_usd: 0, usage, user_message_uuids: ids, queued_turn_count: 0, permission_denials: [],
    modelUsage: { [model.resolvedModel]: { inputTokens: 900, outputTokens: 210, contextWindow: 200_000 } } };
  if (error) emit({ ...common, subtype: 'error_during_execution', is_error: true, errors: [error.message] });
  else emit({ ...common, subtype: 'success', is_error: false, result: text });
}

let ended = false;
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'user') received(message);
  else if (message.type === 'control_response') {
    const { request_id: id, subtype, response, error } = message.response;
    if (subtype === 'success') waiting.get(id)?.resolve(response); else waiting.get(id)?.reject(new Error(error));
    waiting.delete(id);
  } else if (message.type === 'control_request') {
    const reply = response => send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
    if (message.request.subtype === 'initialize') {
      initialized = message.request;
      reply({ commands: [{ name: 'usage', description: '', argumentHint: '', builtin: true }], agents: [], output_style: 'default', available_output_styles: ['default'], models,
        account: { email: 'claude@example.com', subscriptionType: 'max', apiProvider: 'firstParty' }, fast_mode_state: 'on', hooks_applied: true, hook_on_failure_supported: true });
    } else if (message.request.subtype === 'interrupt') {
      abort.abort();
      for (const { reject } of waiting.values()) reject(new Error('interrupted'));
      waiting.clear();
      reply({ still_queued: [], cancelled: queue.splice(0).map(({ uuid }) => uuid) });
    } else reply({});
  }
}).on('close', () => { ended = true; if (!playing) process.exit(0); });
