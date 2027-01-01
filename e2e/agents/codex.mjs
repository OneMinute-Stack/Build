// A scripted Codex: the app-server protocol and `codex exec`, without a model.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { callServer } from './server-tool.mjs';
import { account, diff, note, play, ready, reply, setAccount, state, usage, words } from './play.mjs';
import { replaceFile } from './replace.mjs';

const args = process.argv.slice(2);
const efforts = ['low', 'medium', 'high'].map(reasoningEffort => ({ reasoningEffort, description: reasoningEffort }));
const models = [
  { model: 'gpt-7-codex', displayName: 'GPT-7 Codex', description: 'Large test model', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: efforts, serviceTiers: [{ id: 'priority' }] },
  { model: 'gpt-7-codex-mini', displayName: 'GPT-7 Codex Mini', description: 'Small test model', isDefault: false, defaultReasoningEffort: 'low', supportedReasoningEfforts: efforts },
];

if (args.includes('--version')) {
  console.log(`codex-cli ${account('codex').version ?? '0.172.0'}`);
} else if (args.includes('exec')) {
  let prompt = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) prompt += chunk;
  const summary = readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8').includes('"summary"');
  note('codex', summary ? 'summarize' : 'route', { model: args[args.indexOf('--model') + 1], prompt });
  const { route, summary: text } = await reply();
  console.log(JSON.stringify(summary ? { summary: text } : route));
} else serve();

function serve() {
  const home = process.env.CODEX_HOME, store = join(state, 'codex');
  mkdirSync(store, { recursive: true });
  const send = message => process.stdout.write(JSON.stringify(message) + '\n');
  const file = id => join(store, id + '.json');
  const load = id => { if (!id || !existsSync(file(id))) throw new Error('thread not loaded: ' + id); return JSON.parse(readFileSync(file(id), 'utf8')); };
  const save = thread => { thread.updatedAt = Math.floor(Date.now() / 1000); replaceFile(file(thread.id), JSON.stringify(thread)); };
  const shown = ({ turns, tools, ...thread }) => ({ ...thread, turns: [] });
  const record = (thread, type, payload) => { if (!existsSync(thread.path)) header(thread); appendFileSync(thread.path, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n'); };
  function header(thread) {
    mkdirSync(dirname(thread.path), { recursive: true });
    writeFileSync(thread.path, JSON.stringify({ type: 'session_meta', payload: { id: thread.id, cwd: thread.cwd, thread_source: thread.threadSource, dynamic_tools: thread.tools } }) + '\n');
  }
  function create(params, turns = []) {
    const id = randomUUID();
    const thread = { id, cwd: params.cwd, name: null, preview: '', createdAt: Math.floor(Date.now() / 1000), threadSource: params.threadSource ?? null, tools: params.dynamicTools ?? [], turns,
      path: join(home, 'sessions', '2026', '01', '01', `rollout-2026-01-01T00-00-00-${id}.jsonl`) };
    save(thread);
    return thread;
  }
  const policy = params => ({ approvalPolicy: params.approvalPolicy, model: params.model,
    sandbox: { type: { 'danger-full-access': 'dangerFullAccess', 'read-only': 'readOnly' }[params.sandbox] ?? 'workspaceWrite', networkAccess: false } });

  let active, sequence = 0;
  const terminals = [];
  const waiting = new Map(), remembered = new Set();
  const request = (method, params) => new Promise((resolve, reject) => { const id = 'ask-' + ++sequence; waiting.set(id, { resolve, reject }); send({ id, method, params }); })
    .finally(() => send({ method: 'serverRequest/resolved', params: { threadId: params.threadId, requestId: 'ask-' + sequence } }));

  // Servers with more tools, by thread.
  const servers = new Map(), server = 'oneminute_preview';
  function start(params) {
    const thread = load(params.threadId), turn = { id: randomUUID(), status: 'inProgress', startedAt: Date.now() / 1000, items: [] };
    const abort = new AbortController(), queue = [], ids = { threadId: thread.id, turnId: turn.id };
    const persist = () => { const saved = load(thread.id); saved.turns = [...saved.turns.filter(other => other.id !== turn.id), turn]; saved.preview ||= thread.preview; save(saved); };
    const emit = (method, more) => send({ method, params: { ...ids, ...more } });
    const complete = item => { turn.items = [...turn.items.filter(other => other.id !== item.id), item]; persist(); emit('item/completed', { item }); };
    const user = (input, clientId) => {
      const text = input.map(part => part.text ?? '').join('\n').trim();
      thread.preview ||= text.slice(0, 200);
      record(thread, 'event_msg', { type: 'user_message', message: text });
      complete({ type: 'userMessage', id: randomUUID(), clientId, content: input });
      return text;
    };
    const free = params.approvalPolicy === 'never';
    async function serverTool(tool, input) {
      const config = servers.get(thread.id);
      if (!config) throw new Error('This thread has no tool ' + tool);
      const item = { type: 'mcpToolCall', id: randomUUID(), server, tool, arguments: input, status: 'inProgress', result: null, error: null };
      emit('item/started', { item });
      const refused = free && config.default_tools_approval_mode !== 'approve';
      const result = refused ? { isError: true, content: [{ type: 'text', text: 'MCP tool call requires approval, but approval policy is never' }] } : await callServer(config, tool, input);
      const text = result.content.map(part => part.text ?? '').join('\n');
      complete({ ...item, status: result.isError ? 'failed' : 'completed', ...(result.isError ? { error: { message: text } } : { result }) });
      return { success: !result.isError, text, images: [] };
    }
    const actor = {
      async say(text) {
        const id = randomUUID();
        emit('item/started', { item: { type: 'agentMessage', id, text: '' } });
        for (const delta of words(text)) emit('item/agentMessage/delta', { itemId: id, delta });
        complete({ type: 'agentMessage', id, text });
      },
      async think(text) { const id = randomUUID(); emit('item/started', { item: { type: 'reasoning', id, summary: [] } }); emit('item/reasoning/summaryTextDelta', { itemId: id, delta: text }); complete({ type: 'reasoning', id, summary: [text], status: 'completed' }); },
      async run({ command, output, exit, ask }) {
        const item = { type: 'commandExecution', id: randomUUID(), command, cwd: thread.cwd, commandActions: [], status: 'inProgress' };
        emit('item/started', { item });
        const allowed = !ask || free || (await request('item/commandExecution/requestApproval', { ...ids, itemId: item.id, command, cwd: thread.cwd, reason: null })).decision === 'accept';
        abort.signal.throwIfAborted();
        if (allowed && output) emit('item/commandExecution/outputDelta', { itemId: item.id, delta: output });
        complete({ ...item, aggregatedOutput: allowed ? output : '', status: !allowed ? 'declined' : exit ? 'failed' : 'completed', ...(allowed && { exitCode: exit }) });
        return allowed;
      },
      serve({ id, command }) { terminals.push({ itemId: id, processId: id, command, cwd: thread.cwd, threadId: thread.id }); },
      async edit({ path, before, after, ask, write }) {
        const item = { type: 'fileChange', id: randomUUID(), status: 'inProgress', changes: [{ path, kind: { type: before ? 'update' : 'add' }, diff: diff(before, after) }] };
        emit('item/started', { item });
        const answer = !ask || free || remembered.has(path) ? 'accept' : (await request('item/fileChange/requestApproval', { ...ids, itemId: item.id, reason: 'Change ' + path })).decision;
        if (answer === 'acceptForSession') remembered.add(path);
        const allowed = /^accept/.test(answer);
        abort.signal.throwIfAborted();
        if (allowed) write();
        complete({ ...item, status: allowed ? 'completed' : 'declined' });
        return allowed;
      },
      async tool(tool, input) {
        // Like the real one, a thread keeps the tools it started with. Others only come from a server.
        if (!thread.tools.some(({ name }) => name === tool)) return serverTool(tool, input);
        const item = { type: 'dynamicToolCall', id: randomUUID(), tool, arguments: input, status: 'inProgress' };
        emit('item/started', { item });
        const { success, contentItems } = await request('item/tool/call', { ...ids, callId: item.id, tool, arguments: input });
        complete({ ...item, status: success ? 'completed' : 'failed', success, contentItems: contentItems.map(part => part.type === 'inputImage' ? { type: 'inputText', text: '[image]' } : part) });
        return { success, text: contentItems.map(part => part.text ?? '').join('\n'), images: contentItems.filter(part => part.imageUrl).map(part => part.imageUrl.length) };
      },
      async ask(question, options) {
        const { answers } = await request('item/tool/requestUserInput', { ...ids, itemId: randomUUID(), questions: [{ id: 'q', header: 'Choice', question, options: options.map(label => ({ label, description: '' })) }] });
        return answers.q?.answers?.[0] ?? '';
      },
    };
    active = { turn, abort, steer(next) { queue.push(user(next.input, next.clientUserMessageId)); } };
    note('codex', 'turn', { threadId: thread.id, model: params.model, effort: params.effort, tier: params.serviceTierForTurn, sandbox: params.sandboxPolicy?.type, approval: params.approvalPolicy, mode: params.collaborationMode?.mode, context: params.additionalContext, input: params.input });
    setImmediate(async () => {
      send({ method: 'turn/started', params: { threadId: thread.id, turn } });
      record(thread, 'turn_context', { turn_id: turn.id, model: params.model });
      let error = null;
      try {
        queue.push(user(params.input, params.clientUserMessageId));
        while (queue.length) await play('codex', queue.shift(), thread.cwd, actor, abort.signal);
        turn.status = 'completed';
      } catch (cause) {
        turn.status = abort.signal.aborted ? 'interrupted' : 'failed';
        if (!abort.signal.aborted) error = { message: cause.message };
      }
      record(thread, 'token_usage_record', { turn_id: turn.id, turn_token_usage: usage });
      emit('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: usage.total_tokens }, modelContextWindow: 200_000 } });
      persist(); active = undefined;
      send({ method: 'turn/completed', params: { threadId: thread.id, turn: { ...turn, items: [], error } } });
    });
    return { turn: { id: turn.id, status: 'inProgress', items: [] } };
  }

  const methods = {
    initialize: () => ({ userAgent: 'e2e' }),
    'account/read': () => { const { connected } = account('codex'); return { account: connected ? { type: 'chatgpt', email: 'codex@example.com', planType: 'pro' } : null, requiresOpenaiAuth: true }; },
    'accountSession/list': () => ({ activeSessionId: 's', sessions: [{ sessionId: 's', email: 'codex@example.com', displayName: 'Casey Tester' }] }),
    'account/login/start': () => {
      note('codex', 'login', {});
      const timer = setInterval(() => {
        if (!account('codex').declined) return;
        clearInterval(timer);
        send({ method: 'account/login/completed', params: { loginId: 'login-1', success: false, error: 'access_denied' } });
      }, 50);
      timer.unref();
      return { type: 'chatgpt', loginId: 'login-1', authUrl: 'https://auth.openai.com/oauth/authorize?e2e=1' };
    },
    'account/login/cancel': () => ({ status: 'canceled' }),
    'account/logout': () => { setAccount('codex', { connected: false }); return {}; },
    'account/rateLimits/read': () => ({ rateLimits: { primary: { usedPercent: 27, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 } } }),
    'model/list': () => ({ data: models, nextCursor: null }),
    'config/read': () => ({ config: {} }),
    'thread/list': ({ cwd }) => ({ data: readdirSync(store).filter(name => name.endsWith('.json')).map(name => load(name.slice(0, -5))).filter(thread => thread.cwd === cwd && thread.turns.length).sort((a, b) => b.updatedAt - a.updatedAt).map(shown), nextCursor: null }),
    'thread/start': async params => { await ready(); const thread = create(params); servers.set(thread.id, undefined); note('codex', 'thread', { threadId: thread.id, tools: thread.tools.map(tool => tool.name), sandbox: params.sandbox, source: params.threadSource }); return { thread: shown(thread), ...policy(params) }; },
    'thread/read': ({ threadId }) => ({ thread: shown(load(threadId)) }),
    'thread/resume': params => {
      // New settings are ignored until a loaded thread is released.
      if (!servers.has(params.threadId)) servers.set(params.threadId, params.config?.['mcp_servers.' + server]);
      return { thread: shown(load(params.threadId)), ...policy(params) };
    },
    'thread/fork': params => {
      const source = load(params.threadId), end = source.turns.findIndex(turn => turn.id === params.lastTurnId);
      if (end < 0) throw new Error('turn not found');
      const thread = create({ ...params, dynamicTools: source.tools, threadSource: params.threadSource ?? source.threadSource }, source.turns.slice(0, end + 1));
      thread.preview = source.preview; save(thread); header(thread);
      return { thread: shown(thread), ...policy(params) };
    },
    'thread/delete': ({ threadId }) => { const thread = load(threadId); rmSync(thread.path, { force: true }); rmSync(file(threadId)); return {}; },
    'thread/unsubscribe': ({ threadId }) => { servers.delete(threadId); return {}; },
    'thread/backgroundTerminals/list': ({ threadId }) => ({ data: terminals.filter(terminal => terminal.threadId === threadId).map(({ threadId, ...terminal }) => terminal), nextCursor: null }),
    'thread/inject_items': ({ threadId, items }) => { note('codex', 'history', { threadId, items }); return {}; },
    'thread/turns/list': ({ threadId, limit, cursor }) => {
      const turns = load(threadId).turns, end = cursor ? Number(cursor) : turns.length, from = Math.max(0, end - limit);
      return { data: turns.slice(from, end).reverse(), nextCursor: from ? String(from) : null };
    },
    'turn/start': start,
    'turn/steer': params => { if (active?.turn.id !== params.expectedTurnId) throw new Error('no active turn to steer'); note('codex', 'steer', { input: params.input }); active.steer(params); return { turnId: active.turn.id }; },
    'turn/interrupt': () => { if (!active) throw new Error('no active turn'); active.abort.abort(); for (const { reject } of waiting.values()) reject(new Error('interrupted')); waiting.clear(); return {}; },
  };
  const input = createInterface({ input: process.stdin });
  input.on('line', async line => {
    const message = JSON.parse(line);
    if (!message.method) { waiting.get(message.id)?.resolve(message.result); waiting.delete(message.id); return; }
    if (message.id === undefined) return;
    try {
      if (!methods[message.method]) throw new Error('The test Codex does not know ' + message.method);
      send({ id: message.id, result: await methods[message.method](message.params ?? {}) });
    } catch (error) { note('codex', 'error', { method: message.method, message: error.message }); send({ id: message.id, error: { code: -32000, message: error.message } }); }
  });
  input.on('close', () => process.exit(0));
}
