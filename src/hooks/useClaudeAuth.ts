import { useEffect, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { clearModelCache } from "../services/chat/models";
import { claudePlanCache, claudeUsageKey } from "../services/claudePlanUsage";

type ClaudeAccount = {
  connected: boolean; pending: boolean; installing: boolean; installed: boolean;
  email: string | null; authMethod: string | null; subscriptionType: string | null; error: string | null;
};
const signedOut: ClaudeAccount = { connected: false, pending: false, installing: false, installed: false, email: null, authMethod: null, subscriptionType: null, error: null };
const usesApiBilling = (account: ClaudeAccount) => account.connected && ["api_key", "api_key_helper", "third_party"].includes(account.authMethod ?? "");
let snapshot = { account: signedOut, busy: false, restoring: isTauri(), notice: "", checkedAt: undefined as number | undefined };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => snapshot;
let pending: Promise<ClaudeAccount> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let operation = 0;
function update(next: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}
function received(account: ClaudeAccount) {
  if (claudeUsageKey(account) !== claudeUsageKey(snapshot.account)) claudePlanCache.clear();
  if (JSON.stringify(account) !== JSON.stringify(snapshot.account)) {
    clearModelCache();
    window.dispatchEvent(new Event("build-agent-auth-changed"));
  }
  update({ account, checkedAt: Date.now(), restoring: false, notice: account.error ?? (account.installing
    ? "Installing the official Claude Code executable…"
    : account.pending ? "Finish signing in with Claude Code in your browser, then return to Build."
    : usesApiBilling(account) ? "Claude Code reports an API or cloud-provider configuration. Connect your Claude account to use your subscription; existing API configuration can take precedence over native sign-in." : "") });
  clearTimeout(timer);
  if (account.pending) timer = setTimeout(() => void refresh().catch(() => {}), 1500);
}
async function refresh() {
  if (!isTauri()) return signedOut;
  const version = operation;
  pending ??= invoke<ClaudeAccount>("claude_auth_status").finally(() => { pending = undefined; });
  try {
    const account = await pending;
    if (version === operation && !snapshot.busy) received(account);
    return account;
  } catch (error) {
    if (version === operation) update({ restoring: false, notice: String(error) });
    throw error;
  }
}
async function action(name: "login" | "cancel_login" | "disconnect") {
  if (!isTauri() || snapshot.busy) return;
  operation++;
  clearTimeout(timer);
  update({ busy: true, notice: name === "login" ? "Starting Claude Code sign-in…" : "" });
  try {
    if (name === "login") received(await invoke<ClaudeAccount>("claude_login"));
    else {
      await invoke(`claude_${name}`);
      received({ ...signedOut, installed: snapshot.account.installed });
    }
  } catch (error) { update({ notice: String(error) }); }
  finally { update({ busy: false, restoring: false }); }
}
const login = () => action("login");
const cancel = () => action("cancel_login");
const disconnect = () => action("disconnect");

export function useClaudeAuth() {
  const state = useSyncExternalStore(subscribe, getSnapshot);
  const apiBilling = usesApiBilling(state.account);
  const plan = state.account.subscriptionType?.trim();
  const subscriptionLabel = apiBilling ? "Not active for this connection"
    : plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}`
    : state.account.authMethod === "claude.ai" ? "Claude subscription" : "Not reported by Claude Code";
  useEffect(() => {
    void refresh().catch(() => {});
    const focused = () => { if (!snapshot.busy) void refresh().catch(() => {}); };
    window.addEventListener("focus", focused);
    return () => window.removeEventListener("focus", focused);
  }, []);
  return { ...state, apiBilling, subscriptionLabel, refresh, login, cancel, disconnect };
}
