import type { Provider } from "./chat/native";
export const providers = { codex: "ChatGPT", claude: "Claude" };

// Display only. Keep the provider's wire values for auth and cache identity.
// https://github.com/openai/codex/blob/main/codex-rs/protocol/src/auth.rs#L134
const chatGPTPlans = new Map([
  ["free", "Free"], ["go", "Go"], ["plus", "Plus"],
  ["prolite", "Pro"], ["pro", "Pro (More)"], ["promax", "Pro (Max)"],
  ["team", "Team"], ["business", "Business"],
  ["self_serve_business_prolite", "Self Serve Business ProLite"],
  ["self_serve_business_usage_based", "Self Serve Business Usage Based"],
  ["enterprise", "Enterprise"], ["ent26", "Enterprise"], ["hc", "Enterprise"],
  ["hc_consumption", "Enterprise"], ["law", "Enterprise"], ["finserv", "Enterprise"],
  ["enterprise_cbp_automation", "Enterprise (Automation)"],
  ["enterprise_cbp_usage_based", "Enterprise CBP Usage Based"],
  ["edu", "Edu"], ["education", "Edu"], ["edu_plus", "Edu Plus"], ["edu_pro", "Edu Pro"],
  ["sci", "Academic Researchers"], ["sci_plus", "Academic Researchers Plus"],
]);

export function chatGPTPlanName(raw?: string | null) {
  const name = chatGPTPlans.get(raw?.trim().toLowerCase() ?? "");
  return name ? "ChatGPT " + name : null;
}

export type Limit = { label?: string; usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
export type Limits = { primary?: Limit | null; secondary?: Limit | null; planType?: string | null };
export type Counts = { input: number; cached: number | null; writes: number | null; output: number };
export type RequestCounts = { requests: number; unattributed: number };
export type RecordRow = Counts & RequestCounts & { day: string; provider: Provider; model: string };
export const total = (row: Counts) => row.input + row.output + (row.cached ?? 0) + (row.writes ?? 0);
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
export function cachedPercentage({ input, cached, writes }: Counts) {
  if (cached == null) return null;
  const allInput = input + cached + (writes ?? 0);
  return allInput > 0 ? percent.format(cached / allInput) : null;
}
export const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export function summarize(rows: RecordRow[]) {
  const models = new Map<string, RecordRow>();
  const days = new Map<string, number>();
  const requests = new Map<string, RequestCounts>();
  const overall: Counts = { input: 0, cached: null, writes: null, output: 0 };
  let first = "";
  for (const row of rows) {
    const daily = requests.get(row.day) ?? { requests: 0, unattributed: 0 };
    daily.requests += row.requests ?? 0;
    daily.unattributed += row.unattributed ?? 0;
    requests.set(row.day, daily);
    if (row.requests === row.unattributed && !total(row)) continue;
    const key = JSON.stringify([row.provider, row.model]);
    const model = models.get(key) ?? { ...row, requests: 0, unattributed: 0, input: 0, cached: null, writes: null, output: 0 };
    model.requests += row.requests ?? 0;
    model.unattributed += row.unattributed ?? 0;
    for (const counts of [overall, model]) {
      counts.input += row.input;
      if (row.cached != null) counts.cached = (counts.cached ?? 0) + row.cached;
      counts.output += row.output;
      if (row.writes != null) counts.writes = (counts.writes ?? 0) + row.writes;
    }
    models.set(key, model);
    days.set(row.day, (days.get(row.day) ?? 0) + total(row));
    if (!first || row.day < first) first = row.day;
  }
  return { overall, days, requests, first, models: [...models.values()].sort((a,b) => total(b) - total(a)) };
}
export function calendar(year: number, days: Map<string, number>) {
  const start = new Date(Date.UTC(year, 0, 1));
  const cells = [];
  const months = [];
  let peak = 0;
  for (let date = new Date(start); date.getUTCFullYear() === year; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0,10);
    const value = days.get(day) ?? 0;
    peak = Math.max(value, peak);
    const index: number = start.getUTCDay() + cells.length;
    const column = Math.floor(index / 7) + 1;
    if (date.getUTCDate() === 1) months.push({ column, name: date.toLocaleString("en", { month: "short", timeZone: "UTC" }) });
    cells.push({ day, value, column, row: index % 7 + 1 });
  }
  return { cells, months, peak, weeks: Math.ceil((start.getUTCDay() + cells.length) / 7) };
}
export function resetLabel(seconds: number | null, now: number) {
  if (!seconds) return "Reset time unavailable";
  const min = Math.ceil((seconds * 1000 - now) / 60000);
  if (min <= 0) return "Reset due · refresh";
  const hours = Math.floor(min / 60);
  return "Resets in " + (hours >= 24 ? Math.floor(hours / 24) + "d " + hours % 24 + "h" : (hours ? hours + "h " : "") + min % 60 + "m");
}
export function limitName(minutes: number | null) {
  if (!minutes) return "Usage limit";
  if (minutes === 10080) return "Weekly limit";
  if (minutes === 1440) return "Daily limit";
  return minutes % 60 ? minutes + "-minute limit" : minutes / 60 + "-hour limit";
}
export function refreshed(time: number | undefined, now: number) {
  if (!time) return "Not refreshed";
  const min = Math.floor((now - time) / 60000);
  return min < 1 ? "Just now" : min < 60 ? min + " min ago" : Math.floor(min / 60) + "h ago";
}
