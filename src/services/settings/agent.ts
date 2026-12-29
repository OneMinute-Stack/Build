import type { Preferences } from "./preferences";
import type { NativeEvent, Provider } from "../chat/native";

export type CodingPermission = "ask" | "read-only" | "acceptEdits";

export function fullAccessBlocked(provider: Provider, { fileAccess, network, install }: Pick<Preferences, "fileAccess" | "network" | "install">) {
  return (provider === "codex" && fileAccess === "Read only") || network === "Decline" || install === "Decline";
}

export function isCodingWriter(provider: Provider, mode: string) {
  return provider === "codex" ? mode === "agent" : mode === "default" || mode === "acceptEdits";
}

export function withFullAccess(provider: Provider, mode: string, granted: boolean, preferences: Preferences) {
  return isCodingWriter(provider, mode) && granted && !fullAccessBlocked(provider, preferences) ? "full" : mode;
}

// The native providers encode collaboration and permission choices in a single mode.
export function codingMode(provider: Provider, preferences: Pick<Preferences, "fileAccess" | "plan">, permission: CodingPermission = "ask") {
  if (provider === "codex" && (preferences.fileAccess === "Read only" || permission === "read-only")) return "read-only";
  if (preferences.plan) return "plan";
  if (provider === "claude") return permission === "acceptEdits" ? "acceptEdits" : "default";
  return "agent";
}

export function codingInstructions(preferences: Preferences) {
  return [preferences.instructions.trim(), preferences.language === "Automatic" ? "" : `Reply in ${preferences.language} unless I request another language.`].filter(Boolean).join("\n");
}

// A direct grant applies to this Claude coding turn only. Read the composer's
// text before adding files, conversation transfers, or other model output.
export function claudeTurnMode(mode: string, text: string) {
  if (mode !== "default" || /[?？]|\b(?:if|unless|except|but|not|never|don't|don’t|read[ -]only|without)\b/i.test(text)) return mode;
  const grant = /^\s*(?:i (?:give|grant) you|you (?:have|can have)) (?:project |file )?(?:write(?:[ -]only)?|edit) (?:access|permission)(?=$|[.,!\n]| (?:please |now |fix |implement |apply |edit |write |update |change ))/i;
  return grant.test(text) ? "acceptEdits" : mode;
}

const shells = ["Bash", "PowerShell"];

// Shared by the Claude pre-tool hook and Build's approval handler. Sandboxed
// shell execution must still respect the user's install and network choices.
export const installsDependency = /\b(?:(?:npm|pnpm|yarn|bun|pip3?|cargo|uv|gem|composer|winget|choco|scoop)\s+(?:install|add|i|ci)|go\s+get|Install-(?:Module|Package))\b/i;
export const downloadsData = /\b(?:curl|wget|git\s+(?:clone|pull|push|fetch)|Invoke-(?:WebRequest|RestMethod)|iwr|irm|Start-BitsTransfer)\b/i;

export function commandApproval(request: NativeEvent) {
  const p = request.params;
  if (p.questions?.length || p.input?.questions?.length) return;
  if (request.method === "item/commandExecution/requestApproval" && (!p.availableDecisions || p.availableDecisions.includes("accept"))) return { decision: "accept" };
  if (request.method === "claude/permission" && shells.includes(p.toolName)) return { behavior: "allow" };
}

// A running turn keeps its original sandbox. Answer only access requests the
// provider understands. Questions, plan confirmations and elicitations stay manual.
export function fullAccessApproval(request: NativeEvent) {
  const p = request.params;
  if (p.questions?.length || p.input?.questions?.length || p.input?.plan || p.requestedSchema) return;
  if (request.method === "item/permissions/requestApproval" && p.permissions) {
    return { permissions: p.permissions, scope: "turn" };
  }
  if (request.method === "item/fileChange/requestApproval" && (!p.availableDecisions || p.availableDecisions.includes("accept"))) {
    return { decision: "accept" };
  }
  if (request.method === "claude/permission" && [
    "Read", "Glob", "Grep", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "SandboxNetworkAccess",
  ].includes(p.toolName)) return { behavior: "allow" };
  return commandApproval(request);
}

// Only classify explicit provider approvals. This does not replace a provider sandbox.
export function declinedRequest(request: NativeEvent, preferences: Preferences) {
  if (!["claude/permission", "item/commandExecution/requestApproval", "item/permissions/requestApproval"].includes(request.method)) return;
  const p = request.params ?? {};
  const claude = request.method === "claude/permission";
  const command = request.method === "item/commandExecution/requestApproval" || (claude && shells.includes(p.toolName));
  const text = command ? String(p.command ?? p.input?.command ?? "") : "";
  if (preferences.install === "Decline" && installsDependency.test(text)) return "Dependency installation";
  if (preferences.network === "Decline" && (
    (claude && ["WebFetch", "WebSearch", "SandboxNetworkAccess"].includes(p.toolName)) || p.networkApprovalContext ||
    p.permissions?.network?.enabled || downloadsData.test(text)
  )) return "Network access";
}

export function defaultCodingModel(models: { provider: Provider; id: string; isDefault: boolean }[], preferences: Preferences) {
  const provider = preferences.provider === "Claude Code" ? "claude" : "codex";
  const id = provider === "claude" ? preferences.claudeModel : preferences.codexModel;
  const available = models.filter(model => model.provider === provider);
  const model = available.find(model => model.id === id) ?? available.find(model => model.isDefault) ?? available[0];
  return model ? provider + ":" + model.id : "";
}
