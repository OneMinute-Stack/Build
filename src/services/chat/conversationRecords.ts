import { activityTitle, isActivityFailed } from "./activity.ts";
import type { AgentItem } from "./native";

// What one chat item tells another model. Reasoning, raw tool arguments,
// approvals and attachment payloads never cross providers.
export type ConversationRecord = {
  id: string;
  kind: "user" | "assistant" | "summary" | "command" | "files" | "tool";
  text: string;
  command?: string;
  result?: string;
  paths?: string[];
  at?: number;
  // Set when more than one model took part.
  from?: string;
};
export type ConversationSummary = { id: string; text: string; at?: number };

// Commands and their output can print credentials. Mask the recognizable ones.
const secrets: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted private key]"],
  [/\b(?:sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[abeprs]-[\w-]{10,}|\bAKIA[A-Z\d]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+/g, "[redacted]"],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{12,}/gi, "$1 [redacted]"],
  [/(:\/\/[^\s:/@]{1,200}:)[^\s@/]{1,200}@/g, "$1[redacted]@"],
  [/\b([A-Z\d_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)["']?\s*[=:]\s*["']?)[^\s"']{6,}/g, "$1[redacted]"],
  [/(\b(?:password|passwd|secret|api_?key|access_?token|client_?secret)["']?\s*[=:]\s*["'])[^"'\n]{4,}/gi, "$1[redacted]"],
  [/(--?(?:password|token|secret|api-?key)[= ]["']?)[^\s"']{4,}/gi, "$1[redacted]"],
];
export function redact(text: string) {
  return secrets.reduce((value, [pattern, mask]) => value.replace(pattern, mask), text);
}

// Claude saves a command as tool input. Codex saves the command line itself.
function commandLine(detail = "") {
  try {
    const input = JSON.parse(detail);
    if (Array.isArray(input?.argv)) return input.argv.join(" ");
    if (typeof input?.command === "string") return input.command;
  } catch { /* Already a command line. */ }
  return detail;
}

export function conversationRecord(item: AgentItem): ConversationRecord | undefined {
  const { id, text, timestamp: at } = item;
  if (item.kind === "user") {
    if (item.delivery && item.delivery !== "sent") return;
    const images = item.images?.length;
    const note = images ? `[${images} attached ${images === 1 ? "image" : "images"} not included]` : "";
    return text || note ? { id, at, kind: "user", text: [text, note].filter(Boolean).join("\n") } : undefined;
  }
  if (item.kind === "assistant") return text.trim() ? { id, at, kind: "assistant", text } : undefined;
  switch (item.activity) {
    case "edit": {
      const paths = item.changes?.map(change => change.path) ?? item.paths ?? [];
      if (!paths.length || isActivityFailed(item)) return;
      return { id, at, kind: "files", paths, text: redact((item.changes ?? []).map(change => change.diff).filter(Boolean).join("\n")) };
    }
    case "command": return {
      id, at, kind: "command", command: redact(commandLine(item.detail)), text: redact(text),
      result: (item.status ?? "unknown") + (item.exitCode ? `, exit code ${item.exitCode}` : ""),
    };
    // The receiving model can look at files itself. Name other tools without
    // their arguments or results.
    case "search": return item.webSearch ? { id, at, kind: "tool", text: activityTitle(item) } : undefined;
    case "tool": return { id, at, kind: "tool", text: activityTitle(item), result: item.status };
  }
}

export function conversationRecords(items: AgentItem[], summary?: ConversationSummary) {
  const records: ConversationRecord[] = summary ? [{ ...summary, kind: "summary" }] : [];
  for (const item of items) {
    const record = conversationRecord(item);
    if (record) records.push(record);
  }
  return records;
}
