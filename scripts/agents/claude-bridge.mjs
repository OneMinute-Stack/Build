// Local IPC adapter. Claude Code owns authentication, inference and the agent loop.
import { query, startup } from '@anthropic-ai/claude-agent-sdk/core';
import { listSessions, getSessionMessages, getSessionInfo, deleteSession, forkSession } from '@anthropic-ai/claude-agent-sdk';
import { createInterface } from 'node:readline';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sessionScope } from './claude-sessions.mjs';
import { codingOptions, projectEdit } from './claude-coding.mjs';
import { claudeInput } from './claude-input.mjs';
import { assistantOptions, buildTools } from './claude-tools.mjs';
import { randomUUID } from 'node:crypto';
import { sessionPage, messagePage } from './claude-history.mjs';
import { claudeUsage, savedClaudeUsage } from './claude-usage.mjs';
import { readPlanUsage } from './claude-plan-usage.mjs';
import { readModelCatalog, checkModelAccess, withFastMode } from './claude-models.mjs';

const cwd = await realpath(process.cwd());
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params });
const approvals = new Map();
let active;
let activeInput;
let starting = false;
let lastTurn;
let turnAbort;
const profile = process.env.BUILD_CLAUDE_PROFILE || 'coding';
const board = process.env.BUILD_CLAUDE_BOARD || null;
if (!['coding', 'research', 'design'].includes(profile)) throw new Error('Unsupported Build workflow.');
const assistant = profile !== 'coding';
const modes = assistant ? [profile, 'implement'] : ['default', 'plan', 'acceptEdits', 'verify', 'full'];
const scope = sessionScope(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'build-sessions'), cwd, profile, board);

if (!isAbsolute(process.env.BUILD_CLAUDE_EXECUTABLE ?? '')) {
  throw new Error('Connect Claude Code in Build to install its native executable.');
}
const cli = await realpath(process.env.BUILD_CLAUDE_EXECUTABLE);
// Build passes on the account it knows when it only wants the models or the plan limits.
const known = process.env.BUILD_CLAUDE_ACCOUNT ? JSON.parse(process.env.BUILD_CLAUDE_ACCOUNT) : undefined;
delete process.env.BUILD_CLAUDE_ACCOUNT;
async function authStatus() {
  try {
    const { stdout } = await promisify(execFile)(cli, ['auth', 'status', '--json'], { timeout: 15000, windowsHide: true });
    const value = JSON.parse(stdout);
    return { loggedIn: value.loggedIn === true, authMethod: value.authMethod, subscriptionType: value.subscriptionType };
  } catch { return { loggedIn: false }; }
}
const authHelp = 'Connect Claude Code in Build to complete native sign-in, or configure a supported API or cloud provider.';
async function ownedSession(id) {
  await scope.require(id);
  const info = await getSessionInfo(id, { dir: cwd });
  if (!info) throw new Error('This conversation no longer exists.');
  if (!info.cwd || await realpath(info.cwd) !== cwd) throw new Error('This conversation belongs to another workspace.');
  return info;
}
function ask(method, params, signal) {
  const id = randomUUID();
  return new Promise(resolve => {
    const finish = result => {
      approvals.delete(id);
      signal?.removeEventListener('abort', cancel);
      notify('serverRequest/resolved', { requestId: id });
      resolve(result);
    };
    const cancel = () => finish({ behavior: 'deny', message: 'Request cancelled.', action: 'cancel' });
    if (signal?.aborted) { cancel(); return; }
    approvals.set(id, finish);
    signal?.addEventListener('abort', cancel, { once: true });
    send({ id, method, params });
  });
}
async function dispatch(method, params) {
  switch (method) {
    case 'initialize': return { profile, board, modes, claudeRuntime: process.env.BUILD_CLAUDE_RUNTIME, supportsSteer: true, supportsFastMode: true, supportsBrowser: true, supportsHistory: true, supportsTurnResult: true };
    case 'sessions/list':
      return sessionPage(listSessions, cwd, params.cursor, scope.matches);
    case 'session/read':
      await ownedSession(params.sessionId);
      return { ...await messagePage(getSessionMessages, cwd, params.sessionId, params.cursor, params.limit), sessionId: params.sessionId };
    case 'session/tokenUsage': {
      const { sessionId, messageId } = params;
      if (typeof messageId !== 'string' || !messageId) throw new Error('Missing message ID.');
      await ownedSession(sessionId);
      if (lastTurn?.sessionId === sessionId && lastTurn.ids.has(messageId)) return lastTurn.data;
      return savedClaudeUsage(await getSessionMessages(sessionId, { dir: cwd }), messageId);
    }
    case 'session/fork': {
      if (starting || active) throw new Error('Wait for Claude and its background tasks to finish before branching.');
      await ownedSession(params.sessionId);
      if (typeof params.messageId !== 'string' || !params.messageId) throw new Error('Missing branch message ID.');
      const fork = await forkSession(params.sessionId, { dir: cwd, upToMessageId: params.messageId });
      await scope.bind(fork.sessionId);
      return fork;
    }
    case 'session/delete': {
      if (starting || active) throw new Error('Wait for Claude and its background tasks to finish before deleting.');
      await scope.require(params.sessionId);
      if (await getSessionInfo(params.sessionId, { dir: cwd })) {
        await ownedSession(params.sessionId);
        await deleteSession(params.sessionId, { dir: cwd });
      } else if (!await scope.registered(params.sessionId)) throw new Error('Conversation not found.');
      await scope.remove(params.sessionId);
      return {};
    }
    case 'turn/steer':
      if (!activeInput) throw new Error('Claude is no longer working on this turn. Send your message again.');
      return activeInput.steer(params);
    case 'interrupt': {
      activeInput?.finish();
      turnAbort?.abort();
      const receipt = await active?.interrupt({ cancelQueued: true });
      if (receipt?.cancelled?.length) notify('claude/cancelled', { ids: receipt.cancelled });
      return {};
    }
    case 'query': {
      if (starting || activeInput?.busy) throw new Error('Wait for the current turn to finish.');
      starting = true;
      let input;
      try {
        const auth = await authStatus();
        if (!auth.loggedIn) throw new Error(authHelp);
        if (params.sessionId) await ownedSession(params.sessionId);
        if (!modes.includes(params.mode)) throw new Error('Unsupported Claude permission mode.');
        const sessionId = params.sessionId || params.newSessionId || randomUUID();
        if (!params.sessionId && await getSessionInfo(sessionId, { dir: cwd })) throw new Error('This session already exists. Resume it explicitly.');
        if (assistant && (typeof params.systemPrompt !== 'string' || !Array.isArray(params.tools))) throw new Error('Missing Build workflow configuration.');
        await scope.bind(sessionId);
        if (activeInput) {
          const previous = activeInput;
          if (assistant || !previous.canResume(params)) throw new Error('Wait for Claude’s background task to finish before changing settings.');
          await checkModelAccess(active, auth, params.model || 'default', params.fastMode);
          if (previous !== activeInput) throw new Error('The background task just ended. Send your message again.');
          previous.start(params.content, params.messageId);
          return { sessionId };
        }
        turnAbort = new AbortController();
        input = claudeInput(sessionId, params.messageId, params);
        active = query({
          prompt: input.stream,
          options: withFastMode({
            cwd, pathToClaudeCodeExecutable: cli,
            ...(params.sessionId ? { resume: sessionId } : { sessionId }),
            model: params.model || 'default',
            effort: params.effort || undefined,
            settingSources: ['user', 'project', 'local'],
            includePartialMessages: true,
            ...(assistant ? assistantOptions(params.systemPrompt, params.tools,
              (tool, args, signal) => ask('item/tool/call', { tool, arguments: args, threadId: sessionId, turnId: params.messageId }, signal),
              turnAbort.signal, params.turnContext) : {}),
            ...(!assistant && params.tools?.length ? {
              mcpServers: { build: buildTools(params.tools,
                (tool, args, signal) => ask('item/tool/call', { tool, arguments: args, threadId: sessionId, turnId: input.turnId }, signal),
                turnAbort.signal) },
            } : {}),
            canUseTool: async (toolName, input, options) => {
              // Build checks the active chat, access mode and origin before operating on a preview,
              // and only returns history from the active chat.
              if (!assistant && params.tools?.some(tool => toolName === `mcp__build__${tool.name}`)) return { behavior: 'allow', updatedInput: input };
              if (assistant && !['WebSearch', 'WebFetch', 'AskUserQuestion'].includes(toolName) && !params.tools.some(tool => toolName === `mcp__build__${tool.name}`)) return { behavior: 'deny', message: 'Tool unavailable in this workflow.' };
              const decision = await ask('claude/permission', {
                toolName, input, toolUseID: options.toolUseID,
                reason: options.decisionReason, blockedPath: options.blockedPath,
                projectEdit: projectEdit(input, options, cwd), onceOnly: options.suppressAlwaysAllowRule === true,
              }, options.signal);
              if (decision.behavior !== 'allow') return { behavior: 'deny', message: decision.message || 'Declined by the user.' };
              // Only question answers may alter the original tool input.
              const updatedInput = toolName === 'AskUserQuestion' ? { ...input, answers: decision.answers ?? {} } : input;
              return { behavior: 'allow', updatedInput };
            },
            ...(!assistant ? codingOptions(params.mode, turnAbort.signal, params.denyNetwork, params.codingInstructions) : {}),
            onElicitation: async (request, options) => {
              if (params.mode === 'verify') return { action: 'decline' };
              const result = await ask('claude/elicitation', request, options.signal);
              return { action: result.action ?? 'cancel', ...(result.content ? { content: result.content } : {}) };
            },
          }, params.fastMode),
        });
        const current = active;
        // Check this runtime's account and catalog before releasing any user input.
        await checkModelAccess(current, auth, params.model || 'default', params.fastMode);
        turnAbort.signal.throwIfAborted();
        input.start(params.content);
        activeInput = input;
        void (async () => {
          try {
            let ids = new Set([params.messageId]);
            let model = null;
            for await (const message of current) {
              if (message.type === 'system' && !message.parent_tool_use_id && !assistant) input.system(message);
              if (message.type === 'assistant' && !message.parent_tool_use_id) {
                ids.add(message.uuid);
                model = message.message.model ?? model;
              }
              // result.usage is per turn. modelUsage can include earlier turns on resume.
              if (message.type === 'result' && !message.parent_tool_use_id) {
                for (const id of message.user_message_uuids ?? []) ids.add(id);
                if (message.usage) lastTurn = { sessionId, ids, data: claudeUsage(model, [message.usage]) };
                ids = new Set();
                input.result(message);
              }
              notify(`claude/${message.type}`, { ...message, turnId: input.turnId,
                ...(message.type === 'result' && input.busy ? { followUpPending: true } : {}) });
            }
          } catch (error) {
            if (!turnAbort.signal.aborted) notify('claude/error', { message: String(error.message ?? error), turnId: input.turnId });
          }
          finally {
            input.finish(); activeInput = undefined;
            turnAbort?.abort(); current.close(); active = undefined;
            for (const finish of [...approvals.values()]) finish({ behavior: 'deny', message: 'Turn ended.', action: 'cancel' });
            notify('claude/idle', { sessionId, turnId: input.turnId });
          }
        })();
        return { sessionId };
      } catch (error) {
        if (input) { input.finish(); activeInput = undefined; turnAbort?.abort(); active?.close(); active = undefined; }
        throw error;
      } finally { starting = false; }
    }
    default: throw new Error('Unsupported SDK operation.');
  }
}
const listingModels = process.argv.includes('--models');
const summarizing = process.argv.includes('--summarize');
if (summarizing || process.argv.includes('--route')) {
  const auth = await authStatus();
  if (!auth.loggedIn) throw new Error(authHelp);
  const model = process.env.BUILD_ROUTE_MODEL;
  let prompt = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) prompt += chunk;
  let release;
  const allowed = new Promise(resolve => { release = resolve; });
  const router = query({
    prompt: (async function* () {
      if (await allowed) yield { type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: prompt } };
    })(),
    options: {
      cwd, model, pathToClaudeCodeExecutable: cli, maxTurns: 1, persistSession: false,
      systemPrompt: summarizing ? 'Summarize the supplied conversation only. Reply with the summary and nothing else.'
        : 'Classify the request only. Reply with a single JSON object without formatting.',
      tools: [], settingSources: [], strictMcpConfig: true, mcpServers: {}, permissionMode: 'dontAsk',
      settings: { disableAllHooks: true },
      env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' },
      canUseTool: async () => ({ behavior: 'deny', message: 'No tools during model selection.' }),
    },
  });
  try {
    await checkModelAccess(router, auth, model);
    release(true);
    for await (const message of router) {
      if (message.type !== 'result') continue;
      if (message.subtype !== 'success' || message.is_error) throw new Error('Model selection failed.');
      send(summarizing ? { summary: message.result } : JSON.parse(message.result.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')));
      break;
    }
  } finally { release(false); router.close(); }
} else if (process.argv.includes('--plan-usage')) {
  if (!(known ?? await authStatus()).loggedIn) send({ status: 'unavailable', limits: [], checkedAt: Date.now() });
  else send(await readPlanUsage(startup, { cwd, pathToClaudeCodeExecutable: cli }));
} else if (listingModels) {
  const auth = known ?? await authStatus();
  if (!auth.loggedIn) { send([]); process.exit(0); }
  const warm = await startup({ options: {
    cwd, pathToClaudeCodeExecutable: cli, persistSession: false,
    settingSources: [], tools: [], mcpServers: {}, strictMcpConfig: true,
    settings: { disableAllHooks: true },
  }, initializeTimeoutMs: 20000 });
  let release;
  const metadata = warm.query((async function* () { await new Promise(resolve => { release = resolve; }); })());
  try {
    // Namespace credential-checked catalog IDs so older, ungated adapters fail closed.
    const models = await readModelCatalog(metadata, auth);
    send(models.map(model => ({ ...model, value: `claude:${model.value}`, isDefault: model.isDefault || model.value === "default" })));
  } finally { release?.(); metadata.close(); }
} else {
  const input = createInterface({ input: process.stdin });
  input.on('line', line => {
    void (async () => {
      let message;
      try {
        message = JSON.parse(line);
        if (!message.method) { approvals.get(message.id)?.(message.result); return; }
        send({ id: message.id, result: await dispatch(message.method, message.params ?? {}) });
      } catch (error) { send({ id: message?.id, error: { message: String(error.message ?? error) } }); }
    })();
  });
  const close = () => { turnAbort?.abort(); active?.close(); process.exit(0); };
  input.on('close', close);
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
}
