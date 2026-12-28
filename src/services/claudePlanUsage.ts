import { invoke } from "@tauri-apps/api/core";
import { createUsageCache } from "./profileCache";
import type { Limit } from "./profile";

type Account = { connected: boolean; email: string | null; authMethod: string | null; subscriptionType: string | null };
export type ClaudePlanUsage = {
  status: "available" | "partial" | "unsupported" | "unavailable";
  limits: Limit[];
  checkedAt: number;
};
export const claudeUsageKey = (account: Account) => account.connected
  ? JSON.stringify([account.email, account.authMethod, account.subscriptionType]) : "signed-out";
export const claudePlanCache = createUsageCache<ClaudePlanUsage>(report => Math.min(
  ...report.limits.map(limit => limit.resetsAt == null ? Infinity : limit.resetsAt * 1000),
));

export function readClaudePlanUsage(account: Account, force = false) {
  const key = claudeUsageKey(account);
  const saved = claudePlanCache.peek(key);
  // Refresh buttons and multiple mounted views share a request; no background polling.
  if (saved && Date.now() - saved.at < 60_000) return Promise.resolve(saved);
  return claudePlanCache.read(key, () => invoke<ClaudePlanUsage>("claude_plan_limits"), force);
}
