// What the scripted agents do. A test gives scenes; the scene whose `when` was
// mentioned last in the prompt runs. Steps:
//   { say }, { think }                      text, streamed like a real reply
//   { run, output, exit, ask }              a shell command (its output is scripted)
//   { edit, to, ask }                       really writes a project file
//   { serve }                               starts a program that keeps running, like a dev server
//   { tool, args }                          calls one of Build's own tools
//   { question, options }                   asks the user and repeats the answer
//   { hold }                                waits until the test calls release(name)
//   { fail }                                ends the turn with an error
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { get } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { replaceFile } from './replace.mjs';

export const state = process.env.BUILD_E2E_AGENT;
// A PID can be reused before the test checks it. Register this launch before
// doing any work, without keeping the agent alive after its work is done.
const id = await new Promise((resolve, reject) => {
  get(process.env.BUILD_BACKEND_URL + '/e2e/agent', { agent: false }, response => {
    response.socket.unref();
    response.resume();
    const id = response.headers['x-agent-id'];
    if (!id) reject(new Error('The test agent could not register.'));
    else resolve(id);
  }).on('error', reject);
});
appendFileSync(join(state, 'processes.jsonl'), JSON.stringify({ agent: basename(process.argv[1], '.mjs'), pid: process.pid, id, args: process.argv.slice(2) }) + '\n');
const json = (name, fallback) => existsSync(join(state, name)) ? JSON.parse(readFileSync(join(state, name), 'utf8')) : fallback;
export const account = name => json('accounts.json', {})[name] ?? {};
export const setAccount = (name, value) => replaceFile(join(state, 'accounts.json'), JSON.stringify({ ...json('accounts.json', {}), [name]: { ...account(name), ...value } }));
/** Everything Build sends is recorded, so tests can check it. */
export const note = (agent, kind, data) => appendFileSync(join(state, 'requests.jsonl'), JSON.stringify({ agent, kind, ...data }) + '\n');
const scripted = () => { const script = json('scenes.json', []); return Array.isArray(script) ? { scenes: script } : script; };

const released = async (name, stop) => { while (!existsSync(join(state, 'held', name))) { await sleep(25); stop?.(); } };
/** Keep the agent from starting a chat while the script says { startHold: name }. */
export const ready = async () => { const { startHold } = scripted(); if (startHold) await released(startHold); };
/** The answer to Build's routing or summary question. `routeHold` keeps it waiting. */
export async function reply() {
  const { route = { decision: 'current', jobs: [] }, summary = 'Summary of the earlier chat.', routeHold } = scripted();
  if (routeHold) await released(routeHold);
  return { route, summary };
}

function stepsFor(prompt) {
  let best, at = -1;
  for (const scene of scripted().scenes ?? []) {
    const found = prompt.lastIndexOf(scene.when);
    if (found > at) { at = found; best = scene; }
  }
  // Build may add context after the message.
  return best?.steps ?? [{ say: 'Finished: ' + prompt.replace(/<(build-[\w-]+)>[^]*<\/\1>/g, '').trim().split('\n').at(-1).slice(0, 120) }];
}

export class Failure extends Error {}

/** Like the commands of real agents, it has its own process group and outlives a stopped agent. */
function serve(name) {
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(state, 'server-' + name)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return { id: 'server-' + name, command: 'npm run ' + name };
}

export async function play(name, prompt, cwd, actor, signal) {
  const stop = () => signal.throwIfAborted();
  for (const step of stepsFor(prompt)) {
    stop();
    if (step.say) await actor.say(step.say);
    else if (step.think) await actor.think(step.think);
    else if (step.hold) await released(step.hold, stop);
    else if (step.serve) actor.serve(serve(step.serve));
    else if (step.run) note(name, 'ran', { command: step.run, allowed: await actor.run({ command: step.run, output: step.output ?? '', exit: step.exit ?? 0, ask: step.ask }) });
    else if (step.edit) {
      const path = resolve(cwd, step.edit), before = existsSync(path) ? readFileSync(path, 'utf8') : '';
      const write = () => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, step.to); };
      note(name, 'edited', { path: step.edit, allowed: await actor.edit({ path, before, after: step.to, ask: step.ask, write }) });
    } else if (step.tool) {
      const result = await actor.tool(step.tool, step.args ?? {});
      stop();
      note(name, 'tool', { tool: step.tool, ...result });
    } else if (step.question) {
      const answer = await actor.ask(step.question, step.options ?? []);
      note(name, 'answer', { answer });
      await actor.say('You chose ' + answer + '.');
    } else if (step.fail) throw new Failure(step.fail);
  }
}

export const words = text => text.match(/\S+\s*|\s+/g) ?? [];
export const usage = { input_tokens: 1200, output_tokens: 340, cached_input_tokens: 200, reasoning_output_tokens: 40, total_tokens: 1540 };
export function diff(before, after) {
  const lines = text => text ? text.replace(/\n$/, '').split('\n') : [];
  const a = lines(before), b = lines(after);
  return `@@ -${a.length ? 1 : 0},${a.length} +1,${b.length} @@\n` + [...a.map(line => '-' + line), ...b.map(line => '+' + line)].join('\n') + '\n';
}
