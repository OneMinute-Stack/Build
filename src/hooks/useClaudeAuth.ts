import { useSyncExternalStore } from "react";
import { providerAccounts, usesApiBilling } from "../services/providerAccounts";

const { subscribe, getSnapshot, refresh, login, cancel, signOut: disconnect } = providerAccounts.claude;

export function useClaudeAuth() {
  const state = useSyncExternalStore(subscribe, getSnapshot);
  const apiBilling = usesApiBilling(state.account);
  const plan = state.account.subscriptionType?.trim();
  const subscriptionLabel = apiBilling ? "Not active for this connection"
    : plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}`
    : state.account.authMethod === "claude.ai" ? "Claude subscription" : "Not reported by Claude Code";
  return { ...state, apiBilling, subscriptionLabel, refresh, login, cancel, disconnect };
}
