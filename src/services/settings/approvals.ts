import { appStorage } from "../appStorage.ts";
import type { NativeEvent } from "../chat/native";
import { commandApproval } from "./agent.ts";

export const durations = [
  { value: "once", label: "Allow once", description: "Ask again next time." },
  { value: "conversation", label: "Allow for this conversation", description: "Remember matching requests in this chat." },
  { value: "project", label: "Allow matches in this project", description: "Remember this request across chats and restarts. Different requests still ask." },
] as const;
export type Duration = typeof durations[number]["value"];
export type Decision = Duration | "decline";
export type Decide = (request: NativeEvent, decision: Decision) => Promise<void>;

export type ApprovalAction = { label: string; directory: string; fingerprint?: string };
type Grant = ApprovalAction & { workspace: string; conversation: string | null };
const storageKey = "build.coding.approvals.v1";
const changed = "build-approvals-changed";

// Only these simple commands can be stored verbatim and shared between shells.
function plainCommand(command: string) {
  if (!command || command.length > 180 || /[\r\n]/.test(command)) return false;
  if (/^(?:npm install|pnpm add|yarn add|bun add) (?:@[a-z0-9_-]+\/)?[a-z0-9][a-z0-9._-]*(?:@[0-9]+(?:\.[0-9]+){0,2})?$/.test(command)) return true;
  if (/[^a-zA-Z0-9_.: -]/.test(command)) return false;
  return /^(?:npm|pnpm|yarn|bun) (?:run )?(?:dev|start|build|lint|test|check|typecheck|preview|format)(?::[a-zA-Z0-9_-]+)*$/.test(command)
    || /^(?:npm ci|(?:npm|pnpm|yarn|bun) install|cargo (?:check|test|build)|(?:npx )?tsc --noEmit|git (?:status|diff|log|branch)(?: --(?:short|stat|oneline|cached))?|pwd|ls(?: -[al]+)?)$/.test(command);
}

// Scripts may contain secrets. Keep the command on the live request only.
// Match the whole invocation, including quoting, flags, newlines and shell.
async function exactCommand(raw: string, directory: string): Promise<ApprovalAction | undefined> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(raw));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    return { label: "Exact command · " + fingerprint.slice(0, 12), directory, fingerprint };
  } catch { return undefined; } // Without a reliable match, only allow once.
}

export async function approvalAction(request: NativeEvent, workspace: string): Promise<ApprovalAction | undefined> {
  const p = request.params;
  if (!workspace || p.questions?.length || p.input?.questions?.length || p.networkApprovalContext || p.additionalPermissions ||
      p.permissions || p.grantRoot || p.input?.dangerouslyDisableSandbox || p.input?.run_in_background) return;
  const claude = request.method === "claude/permission";
  if (p.blockedPath && !(claude && p.toolName === "Read" && p.blockedPath === p.input?.file_path)) return;
  if (commandApproval(request)) {
    const raw = claude ? p.input?.command : p.command;
    if (typeof raw !== "string" || !raw.trim() || raw.includes("\0") || p.input?.cwd || p.input?.env || p.env) return;
    // Codex may display its literal login-shell wrapper. Only unwrap one
    // quoted, simple command from the system shell, never a compound script.
    const wrapped = !claude && /^\/(?:usr\/)?bin\/(?:bash|zsh|sh) -l?c '([^']+)'$/.exec(raw);
    const command = wrapped ? wrapped[1] : raw;
    const directory = claude ? p.cwd ?? workspace : p.cwd;
    if (typeof directory !== "string" || !directory) return;
    return plainCommand(command) ? { label: command, directory } : exactCommand(raw, directory);
  }
  if (claude && p.toolName === "Read") {
    const path = p.input?.file_path;
    if (typeof path === "string" && /^(?:[/]|[A-Za-z]:[\\/])/.test(path) && !/[\r\n]/.test(path))
      return { label: "Read " + path, directory: workspace };
  }
  if (claude && p.toolName === "WebFetch") {
    try {
      const url = new URL(p.input?.url);
      if (url.protocol === "https:" && !url.search && !url.hash && !url.username && !url.password)
        return { label: "Fetch " + url.href, directory: workspace };
    } catch { /* An incomplete URL must be reviewed. */ }
  }
}

export function approvalResult(request: NativeEvent, allow: boolean) {
  if (request.method === "claude/permission") return allow ? { behavior: "allow" } : { behavior: "deny", message: "Declined by the user." };
  return { decision: allow ? "accept" : "decline" };
}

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
export function sameAction(a: ApprovalAction, b: ApprovalAction) {
  return a.label === b.label && a.directory === b.directory && a.fingerprint === b.fingerprint;
}
function matches(grant: Grant, workspace: string, action: ApprovalAction) {
  return grant.workspace === workspace && sameAction(grant, action);
}
export function approved(workspace: string, conversation: string, action: ApprovalAction) {
  return savedApprovals().some(g => matches(g, workspace, action) && (g.conversation === null || g.conversation === conversation));
}
export function remember(workspace: string, conversation: string | null, action: ApprovalAction) {
  const grants = savedApprovals().filter(g => !matches(g, workspace, action) || (conversation !== null && conversation !== g.conversation));
  save([...grants, { workspace, conversation, ...action }]);
}
export function revoke(grant: Grant) {
  save(savedApprovals().filter(g => !matches(g, grant.workspace, grant) || g.conversation !== grant.conversation));
}
export function forgetConversation(workspace: string, conversation: string) {
  const grants = savedApprovals();
  const remaining = grants.filter(g => g.workspace !== workspace || g.conversation !== conversation);
  if (remaining.length !== grants.length) save(remaining);
}
