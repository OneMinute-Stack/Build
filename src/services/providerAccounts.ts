import { claudePlanCache, claudeUsageKey } from "./claudePlanUsage";
import { createProviderAccount, type ProviderAccount } from "./providerAccount";

export type CodexAccount = ProviderAccount & { runtime?: string | null; name: string | null; avatarUrl?: string | null; plan: string | null };
export type ClaudeAccount = ProviderAccount & { installed: boolean; outdated: boolean; runtime?: string | null; authMethod: string | null; subscriptionType: string | null };

export const codexSignedOutNotice = "Signed out. Your saved Codex credentials have been removed from this app.";
export const usesApiBilling = (account: ClaudeAccount) => account.connected && ["api_key", "api_key_helper", "third_party"].includes(account.authMethod ?? "");

const codex = createProviderAccount<CodexAccount>("codex", { connected: false, pending: false, email: null, name: null, plan: null, error: null },
  { signOut: "codex_logout", signedOutNotice: codexSignedOutNotice });
const claude = createProviderAccount<ClaudeAccount>("claude", { connected: false, pending: false, installed: false, outdated: false, email: null, authMethod: null, subscriptionType: null, error: null }, {
  signOut: "claude_disconnect",
  notice: account => usesApiBilling(account) && !account.pending ? "Claude Code reports an API or cloud-provider configuration. Connect your Claude account to use your subscription; existing API configuration can take precedence over native sign-in." : "",
  changed: (next, previous) => { if (claudeUsageKey(next) !== claudeUsageKey(previous)) claudePlanCache.clear(); },
});

/** The only two accounts of this window. */
export const providerAccounts = { codex, claude };
