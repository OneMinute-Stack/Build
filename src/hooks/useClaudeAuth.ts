import { useEffect, useSyncExternalStore } from "react";
import { claudePlanCache, claudeUsageKey } from "../services/claudePlanUsage";
import { createProviderAccount, type ProviderAccount } from "../services/providerAccount";

type ClaudeAccount = ProviderAccount & { installed: boolean; authMethod: string | null; subscriptionType: string | null };
const signedOut: ClaudeAccount = { connected: false, pending: false, installed: false, email: null, authMethod: null, subscriptionType: null, error: null };
const usesApiBilling = (account: ClaudeAccount) => account.connected && ["api_key", "api_key_helper", "third_party"].includes(account.authMethod ?? "");

export const claudeAccount = createProviderAccount("claude", signedOut, {
  signOut: "claude_disconnect",
  notice: account => usesApiBilling(account) && !account.pending ? "Claude Code reports an API or cloud-provider configuration. Connect your Claude account to use your subscription; existing API configuration can take precedence over native sign-in." : "",
  changed: (next, previous) => { if (claudeUsageKey(next) !== claudeUsageKey(previous)) claudePlanCache.clear(); },
});
const { refresh, login, cancel, signOut: disconnect } = claudeAccount;

export function useClaudeAuth() {
  const state = useSyncExternalStore(claudeAccount.subscribe, claudeAccount.getSnapshot);
  const apiBilling = usesApiBilling(state.account);
  const plan = state.account.subscriptionType?.trim();
  const subscriptionLabel = apiBilling ? "Not active for this connection"
    : plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}`
    : state.account.authMethod === "claude.ai" ? "Claude subscription" : "Not reported by Claude Code";
  useEffect(() => {
    const sync = () => { void refresh().catch(() => {}); };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  return { ...state, apiBilling, subscriptionLabel, refresh, login, cancel, disconnect };
}
