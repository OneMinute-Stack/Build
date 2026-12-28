import type { Attachment, Provider, TurnSettings } from "./native";
import type { createAgentSession } from "./session";
import { modelKey, resolveModelSelection, type HarnessModel } from "./models";
import { createHandoff, type Handoff } from "./conversationHistory";
import { otherProvider, type codingThreads } from "./codingThreads";

export type Workflow = "codex" | "claude" | "parallel";
type Session = ReturnType<typeof createAgentSession>;
type Assignment = { provider: Provider; model: HarnessModel; effort: string; role: "Implement" | "Test" };
export type Delegation = { first: Assignment; second: Assignment };
const check = /\b(?:test(?:s|ing)?|verify|verifies|validate|review|audit|check|qa)\b/i;
const write = /\b(?:implement|build|write|create|develop|fix|refactor|add|update|change|code(?= (?:this|a|the|it)))\b/i;

function providerNames(prompt: string) {
  return prompt.toLowerCase().replace(/\b(?:open ?ai|gpt(?:[- ]?\d+(?:\.\d+)*)?(?:[- ](?:astra|sol|terra))?)\b/g, "codex")
    .replace(/\b(?:claude code|anthropic|(?:claude )?(?:sonnet|opus|haiku)(?: \d+(?:\.\d+)*)?)\b/g, "claude");
}

// Recognize explicit cross-provider requests only. Never infer delegation from
// attachments, prior messages, or tool output. The composer previews the plan.
export function workflowFor(prompt: string): Workflow | undefined {
  const text = providerNames(prompt).replace(/\b(claude|codex)\s+(?:(?:at|with|on) )?(?:low|medium|high|xhigh|max)(?: effort| reasoning)?\b/g, "$1");
  if (!check.test(text) || !/\bcodex\b/.test(text) || !/\bclaude\b/.test(text) ||
      /\b(?:don't|don’t|do not|never|without|instead of|not)\s+(?:use |ask |let )?(?:claude|codex)\b/.test(text)) return;
  const names = [...text.matchAll(/\b(codex|claude)\b/g)];
  const first = names[0][1] as Provider;
  const other = names.find(match => match[1] !== first)!;
  const between = text.slice(names[0].index! + first.length, other.index);
  const before = text.slice(0, names[0].index);
  const after = text.slice(other.index! + other[1].length);
  const paired = /^\s*(?:and|&|\+|,|along with)\s*$/.test(between);
  const both = /\b(?:both|independently|in parallel)\b/.test(text);
  const restrict = /\b(?:read[- ]only|no edits?|no writes?|(?:do not|don't|don’t|never|without) (?:edit|modify|change|writ|implement|fix))/;
  if (check.test(between) && check.test(after)) return "parallel";
  if (write.test(between) && !check.test(between) && check.test(after) && !restrict.test(before + between)) return first;
  if (both || restrict.test(text)) return "parallel";
  if (paired) {
    if (/\b(?:use|ask|have|let|with|by|get|tell)\s*$/.test(before) || /^\s*(?:to |please )?(?:run|test|verify|review|check|audit|validate)\b/.test(after)) return "parallel";
    return;
  }
  if (write.test(before) && check.test(after)) return first;
  if (write.test(before) && check.test(between)) return first;
  if (check.test(between) && write.test(after)) return otherProvider(first);
  if (check.test(before) && write.test(between)) return otherProvider(first);
  if (check.test(before) && /\b(?:with|using|by)\s*$/.test(before)) return "parallel";
}

export function assignments(workflow: Workflow, prompt: string, models: HarnessModel[], selected: HarnessModel, effort: string,
  defaults: Record<Provider, string>): Delegation | undefined {
  const first = workflow === "parallel" ? selected.provider : workflow;
  const requested = new Map<string, string>();
  for (const match of providerNames(prompt).matchAll(/\b(claude|codex)\s+(?:(?:at|with|on) )?(low|medium|high|xhigh|max)\b/g)) {
    requested.set(match[1], match[2]);
  }
  function resolve(provider: Provider, role: Assignment["role"]): Assignment | undefined {
    const options = models.filter(m => m.provider === provider);
    const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const words = " " + normalize(prompt) + " ";
    const explicit = options.flatMap(m => [m.id, m.name].map(normalize).map(name => ({ m, name })))
      .filter(({ name }) => name.length > 3 && !["default", "claude", "codex"].includes(name) && words.includes(" " + name + " "))
      .sort((a,b) => b.name.length - a.name.length)[0]?.m;
    const key = explicit ? modelKey(explicit) : selected.provider === provider ? modelKey(selected) : provider + ":" + defaults[provider];
    const choice = resolveModelSelection(options, key, requested.get(provider) ?? effort);
    if (choice.model) return { provider, role, model: choice.model, effort: choice.effort };
  }
  const a = resolve(first, workflow === "parallel" ? "Test" : "Implement");
  const b = resolve(otherProvider(first), "Test");
  return a && b ? { first: a, second: b } : undefined;
}

export function assignmentLabel(job: Assignment) {
  const provider = job.provider === "codex" ? "Codex" : "Claude";
  return [provider, job.model.name, job.effort, job.role === "Test" ? "Test · Read only" : "Implement"].filter(Boolean).join(" · ");
}
export const tester = "This turn is for independent read-only verification. Ignore implementation assignments to other agents. Inspect the actual workspace, run relevant existing tests or diagnostics, and evaluate the requested behavior yourself. Do not write or modify any files, install dependencies, escalate, or delegate. Report pass, fail, or blocked, the exact commands and evidence, findings with file references, and what remains unverified. Never claim an unrun test passed.";
const writer = "For this turn only, your role is implementation. Make the requested change in the workspace. Build will run a separate independent tester after you finish. Do not launch another agent. Summarize changed files and expected behavior.";

export async function runDelegation(plan: Delegation, sessions: Record<Provider, Session>, threads: ReturnType<typeof codingThreads>,
  text: string, files: Attachment[], settings: TurnSettings) {
  const { first, second } = plan;
  const lead = sessions[first.provider], peer = sessions[second.provider];
  const parallel = first.role === "Test";
  if (!parallel && (settings.mode === "plan" || settings.mode === "read-only" || lead.getSnapshot().permission === "read-only")) {
    lead.actions.setError("Implementation requires agent mode with edit access.");
    return false;
  }
  const original = sessions.claude.identity() ? "claude" : sessions.codex.identity() ? "codex" : first.provider;
  // A delayed tester belongs to the original user prompt.
  const submittedAt = Date.now();
  const start = (job: Assignment, handoff?: Handoff) => {
    const s = sessions[job.provider];
    const test = job.role === "Test";
    const instructions = test ? tester : [settings.codingInstructions, writer].filter(Boolean).join("\n");
    return s.actions.send(text, files, { model: job.model.id, effort: job.effort, mode: test ? "verify" : settings.mode,
      ...(job === first && settings.fastMode ? { fastMode: true } : {}),
      codingInstructions: instructions }, (_id, turn, client) => {
      accepted.set(job.provider, { provider: job.provider, turn, client, label: assignmentLabel(job), secondary: job === second });
      const claude = sessions.claude.identity(), codex = sessions.codex.identity();
      if (!claude || !codex || !accepted.has(first.provider)) return;
      const initial = accepted.get(first.provider)!;
      const next = accepted.get(second.provider);
      if (threads.find("claude", claude) || original !== first.provider) threads.link(claude, codex, initial);
      if (next) threads.link(claude, codex, { ...next, lead: initial });
      const root = threads.find("claude", claude);
      if (root) {
        const owner = otherProvider(root.switches[0].provider);
        for (const member of [lead, peer]) member.setApprovalRoot(owner + ":" + root[owner]);
      }
      lead.history.notify();
    }, submittedAt, handoff);
  };
  const accepted = new Map<Provider, { provider: Provider; turn: string; client: string; label: string; secondary: boolean }>();
  // Fix what each model is told before either starts, so parallel tests stay
  // independent. The next message to one of them brings the other's results.
  const forLead = createHandoff(peer, threads), forPeer = createHandoff(lead, threads);
  const leadRun = start(first, forLead);
  if (parallel) {
    const [a, b] = await Promise.all([leadRun, start(second, forPeer)]);
    return a || b;
  }
  if (!await leadRun) return false;
  const finish = async () => {
    if (!await lead.completedTurn()) return;
    await start(second, createHandoff(lead, threads));
  };
  void finish().catch(error => lead.actions.setError(String(error)));
  return true;
}
