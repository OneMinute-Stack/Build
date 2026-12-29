import { appStorage } from "../appStorage.ts";
import type { NativeEvent } from "../chat/native";
import { commandApproval } from "./agent.ts";

export const durations = [
  { value: "once", label: "Allow once", description: "Ask again next time." },
  { value: "conversation", label: "Allow for this conversation", description: "Don’t ask about matching requests again in this chat." },
  { value: "project", label: "Allow matches in this project", description: "Don’t ask about matching requests again in this project, also after a restart." },
] as const;
export type Duration = typeof durations[number]["value"];
export type Decision = Duration | "decline";
export type Decide = (request: NativeEvent, decision: Decision) => Promise<void>;

/** What an approval covers. Only `label`, `directory` and `fingerprint` are saved. */
export type ApprovalAction = {
  label: string;
  directory: string;
  fingerprint?: string;
  /** Completes "A saved approval covers …", shown before the user decides. */
  covers: string;
  /** A command can need several approvals, such as "npm test …" and "git add …". */
  labels?: string[];
  /** The label that Build 0.1.1 and older saved for this request. */
  earlier?: string;
  /** Codex remembers this answer itself, until the conversation ends. */
  session?: unknown;
};
type Saved = Pick<ApprovalAction, "label" | "directory" | "fingerprint">;
type Grant = Saved & { workspace: string; conversation: string | null };
const storageKey = "build.coding.approvals.v1";
const changed = "build-approvals-changed";
const editing = { label: "Edit project files", covers: "edits to files in this project. Protected files, such as Git hooks and agent settings, still ask." };

// Commands that stay the same action when their arguments change. Anything
// else, such as rm, node, curl or git push, has to match word for word.
const similar = new RegExp("^(?:" + [
  "(?:npm|pnpm|yarn|bun) (?:run \\w[\\w:.-]*|test|build|lint|check|typecheck|format|start|dev|preview)",
  "(?:npm|pnpm|yarn|bun|pip3?|uv|cargo|composer) (?:install|add|i|ci)",
  "(?:npx|bunx|pnpm exec|yarn) (?:tsc|eslint|prettier|biome|vitest|jest|mocha|playwright)",
  "(?:cargo|go|dotnet|swift|flutter|mvn|gradle) (?:test|build|check|clippy|fmt|vet)",
  "(?:python3? -m )?(?:pytest|ruff|mypy)",
  "tsc|eslint|prettier|vitest|jest|make \\w[\\w-]*|git (?:add|commit)",
].join("|") + ")(?= |$)");
const installs = /^(?:npm|pnpm|yarn|bun|pip3?|uv|cargo|composer) (?:install|add|i|ci)$/;
// Names from the package registry, never an address or a folder.
const registryPackage = /^(?:-[\w-]+|(?:@[\w.-]+\/)?[\w.-]+(?:(?:@|==)[\w.^~-]+)?)$/;
// Options that act outside the project or start another program, and paths that may leave it.
const reachesFurther = /^--?(?:g|global|C|prefix|cwd|dir|\w*exec|vettool|script-shell)(?:=|$)|(?:^|[=\\/])\.\.(?:[\\/]|$)/;
const absolutePath = /^(?:--?[\w-]+=)?((?:[\\/~]|[A-Za-z]:[\\/]).*)$/;

type Part = { words: string[]; piped: boolean };
/** Split a command where Bash and PowerShell agree. Give up on anything they would expand. */
function parts(command: string): Part[] | undefined {
  const result: Part[] = [{ words: [], piped: false }];
  for (let rest = command.trim(); rest;) {
    // PowerShell also accepts curly quotes, so quoted text cannot contain them.
    const [token, , word, operator] = /^(?:(2>&1|[12]?>\/dev\/null|2>\$null)(?=[ \t;|&]|$)|((?:[\w./:@=+,^~%-]|'[^'\r\n\u2018-\u201f]*'|"[^"$`\\!\r\n\u2018-\u201f]*")+)(?=[ \t;|&]|$)|(&&|\|\|?|;))[ \t]*/.exec(rest) ?? [];
    if (!token) return;
    if (operator) result.push({ words: [], piped: operator === "|" });
    else if (word) result[result.length - 1].words.push(word);
    rest = rest.slice(token.length);
  }
  return result.every(part => part.words.length) ? result : undefined;
}
/** Steps around a command that only print or shorten its output, or stay inside the project. */
function harmless({ words, piped }: Part, workspace: string) {
  const [program, ...rest] = words, text = words.join(" "), last = rest[rest.length - 1];
  if (program === "echo" || text === "true" || text === "pwd") return true;
  if (program === "cd" && rest.length === 1) {
    return !/^-|:$/.test(last) && !leaves(last, workspace);
  }
  return piped && (/^(?:(?:head|tail)(?: -n)?(?: -?\d+)?|wc(?: -[lwc]+)?|cat|Select-Object -(?:First|Last) \d+)$/.test(text)
    || program === "grep" && !!last && !last.startsWith("-") && rest.slice(0, -1).every(flag => /^-[EFinovwx]+$/.test(flag)));
}
function leaves(word: string, workspace: string) {
  const text = word.replace(/['"]/g, ""), path = absolutePath.exec(text)?.[1];
  return reachesFurther.test(text) || !!path && !inside(path, workspace);
}
function similarCommands(command: string, workspace: string) {
  const labels = new Set<string>();
  for (const part of parts(command) ?? [{ words: [], piped: false }]) {
    if (harmless(part, workspace)) continue;
    const start = similar.exec(part.words.join(" "))?.[0];
    if (!start) return;
    const rest = part.words.slice(start.split(" ").length);
    const installing = installs.test(start);
    if (rest.some(word => leaves(word, workspace) || installing && !registryPackage.test(word))) return;
    // Installing what the project already lists does not cover new packages.
    labels.add(installing && rest.every(word => word.startsWith("-")) ? start : start + " …");
  }
  return labels.size ? [...labels] : undefined;
}
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder.replace(/[\\/]$/, "") + (folder.includes("\\") ? "\\" : "/"));

// Scripts may contain secrets. Keep the command on the live request only.
// Match the whole invocation, including quoting, flags, newlines and shell.
async function exactCommand(invocation: unknown, directory: string, covers = "only this exact command in this folder, for Claude and Codex."): Promise<ApprovalAction | undefined> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(invocation));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    return { label: "Exact command · " + fingerprint.slice(0, 12), directory, fingerprint, covers };
  } catch { return undefined; } // Without a reliable match, only allow once.
}
async function commandAction(request: NativeEvent, workspace: string): Promise<ApprovalAction | undefined> {
  const p = request.params, claude = request.method === "claude/permission";
  const raw = claude ? p.input?.command : p.command;
  if (p.kind && p.kind !== "command") return; // Codex also asks before typing into a running program.
  if (typeof raw !== "string" || !raw.trim() || raw.includes("\0") || p.input?.cwd || p.input?.env || p.env) return;
  // Codex may display its literal login-shell wrapper. Only unwrap one
  // quoted command from the system shell.
  const wrapped = !claude && /^\/(?:usr\/)?bin\/(?:bash|zsh|sh) -l?c '([^']+)'$/.exec(raw);
  const command = wrapped ? wrapped[1] : raw;
  const directory = claude ? p.cwd ?? workspace : p.cwd;
  if (typeof directory !== "string" || !directory) return;
  // An approval for the sandbox never covers the same command outside it.
  if (p.input?.dangerouslyDisableSandbox) {
    return exactCommand([raw, "outside the sandbox"], directory, "only this exact command in this folder, outside the sandbox.");
  }
  if (p.blockedPath) {
    const files = parts(command);
    if (p.projectEdit && files?.length === 1 && /^(?:mkdir|touch|cp|mv)$/.test(files[0].words[0])) return { ...editing, directory: workspace };
    return exactCommand([raw, p.blockedPath], directory);
  }
  const labels = inside(directory, workspace) ? similarCommands(command, workspace) : undefined;
  // Build 0.1.1 and older saved simple commands by their text.
  const earlier = /^[a-z][\w.:@/ -]*$/.test(command) ? command : undefined;
  if (!labels) {
    const action = await exactCommand(raw, directory);
    return action && { ...action, earlier };
  }
  const covered = labels.map(label => {
    const start = label.replace(/ …$/, "");
    return !installs.test(start) ? `commands that start with “${start}”` : `“${start}” ${start === label ? "without new packages" : "with any package"}`;
  });
  return { label: labels.join(" + "), labels, directory: workspace, earlier, covers: `${covered.join(" and ")} in this project, for Claude and Codex.` };
}

export async function approvalAction(request: NativeEvent, workspace: string): Promise<ApprovalAction | undefined> {
  const p = request.params, input = p.input;
  if (!workspace || p.onceOnly || p.questions?.length || input?.questions?.length || input?.plan || p.additionalPermissions || p.grantRoot) return;
  const action = (label: string, covers: string, more?: Partial<ApprovalAction>) => ({ label, covers, directory: workspace, ...more });
  if (request.method === "item/permissions/requestApproval" && p.permissions) {
    return action("Extra access", "only this access. Codex remembers it for this conversation.", { session: { permissions: p.permissions, scope: "session" } });
  }
  if (request.method === "item/fileChange/requestApproval") {
    return action("Change these files", "only these files. Codex remembers them for this conversation.", { session: { decision: "acceptForSession" } });
  }
  if (p.permissions) return;
  // A command that is already running asks for an address it is not allowed to reach.
  const sandboxed = request.method === "claude/permission" && p.toolName === "SandboxNetworkAccess";
  if (sandboxed || p.networkApprovalContext) {
    const host = sandboxed ? input?.host : p.networkApprovalContext.host;
    if (!sandboxed && !commandApproval(request) || !/^[\w.:-]+$/.test(host ?? "")) return;
    return action("Connect to " + host, "commands in this project that connect to this address, for Claude and Codex.");
  }
  if (commandApproval(request)) return commandAction(request, workspace);
  if (request.method !== "claude/permission") return;
  if (p.projectEdit && ["Edit", "MultiEdit", "Write", "NotebookEdit"].includes(p.toolName)) return { ...editing, directory: workspace };
  if (p.toolName === "Read") {
    const path = input?.file_path;
    if (p.blockedPath && p.blockedPath !== path) return;
    if (typeof path === "string" && /^(?:[/]|[A-Za-z]:[\\/])/.test(path) && !/[\r\n]/.test(path)) return action("Read " + path, "only this file.");
    return;
  }
  if (p.blockedPath) return;
  if (p.toolName === "WebSearch") return action("Search the web", "every web search.");
  if (p.toolName === "WebFetch") {
    try {
      const url = new URL(input?.url);
      if (url.protocol === "https:" && !url.username && !url.password) {
        return action("Fetch from " + url.host, `every page on ${url.host}.`, { earlier: "Fetch " + url.href });
      }
    } catch { /* An incomplete URL must be reviewed. */ }
    return;
  }
  if (p.toolName === "Skill" && /^[\w:.-]+$/.test(input?.skill ?? "")) return action("Use the skill " + input.skill, "every use of this skill.");
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(p.toolName) ?? [];
  if (tool) return action(`Use ${server} · ${tool}`, "every use of this tool, whatever it is asked to do.");
}

export function approvalResult(request: NativeEvent, allow: boolean) {
  if (request.method === "claude/permission") return allow ? { behavior: "allow" } : { behavior: "deny", message: "Declined by the user." };
  if (request.method === "item/permissions/requestApproval") return { permissions: allow ? request.params.permissions : {}, scope: "turn" };
  return { decision: allow ? "accept" : "decline" };
}
/** Codex only remembers its own answers for a conversation. */
export const durationsFor = (action: ApprovalAction) => durations.filter(option => !action.session || option.value !== "project");

export function savedApprovals(): Grant[] {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(data)) return data.filter(g => typeof g?.workspace === "string" && typeof g.label === "string" &&
      typeof g.directory === "string" && (g.conversation === null || typeof g.conversation === "string"));
  } catch { /* Missing or inaccessible data never grants access. */ }
  return [];
}

function save(grants: Grant[]) {
  appStorage.setItem(storageKey, JSON.stringify(grants));
  window.dispatchEvent(new Event(changed));
}
export function watchApprovals(refresh: () => void) {
  const onStorage = (event: StorageEvent) => { if (!event.key || event.key === storageKey) refresh(); };
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", onStorage);
  return () => { window.removeEventListener(changed, refresh); window.removeEventListener("storage", onStorage); };
}
function matches(grant: Grant, workspace: string, saved: Saved) {
  return grant.workspace === workspace && grant.label === saved.label && grant.directory === saved.directory && grant.fingerprint === saved.fingerprint;
}
const entries = ({ label, labels = [label], directory, fingerprint }: ApprovalAction): Saved[] =>
  labels.map(label => ({ label, directory, ...(fingerprint && { fingerprint }) }));
export function approved(workspace: string, conversation: string, action: ApprovalAction) {
  const grants = savedApprovals().filter(g => g.conversation === null || g.conversation === conversation);
  const allowed = (saved: Saved) => grants.some(grant => matches(grant, workspace, saved));
  return !action.session && (entries(action).every(allowed) || !!action.earlier && allowed({ label: action.earlier, directory: action.directory }));
}
export function remember(workspace: string, conversation: string | null, action: ApprovalAction) {
  const added = entries(action);
  const grants = savedApprovals().filter(g => !added.some(saved => matches(g, workspace, saved)) || (conversation !== null && conversation !== g.conversation));
  save([...grants, ...added.map(saved => ({ workspace, conversation, ...saved }))]);
}
export function revoke(grant: Grant) {
  save(savedApprovals().filter(g => !matches(g, grant.workspace, grant) || g.conversation !== grant.conversation));
}
export function forgetConversation(workspace: string, conversation: string) {
  const grants = savedApprovals();
  const remaining = grants.filter(g => g.workspace !== workspace || g.conversation !== conversation);
  if (remaining.length !== grants.length) save(remaining);
}
