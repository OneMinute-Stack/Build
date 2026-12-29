import type { ContextReference } from "./workspaceContext";
import { readAttachmentImage } from "../attachmentImages.ts";
import { providerAccounts } from "../providerAccounts";
import { displayPrompt, type CodeSelection } from "./codeContext.ts";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
export type Provider = "codex" | "claude";
// Provider payloads are passed through intact; only the display fields are interpreted here.
export type NativeEvent = { id?: string | number; method: string; params: Record<string, any> };
export type ResearchSource = { url: string; title: string; origin: "web" | "saved"; passage?: string };
export type AgentItem = { id: string; assignment?: string; delegated?: boolean; followUp?: boolean; kind: "user" | "assistant" | "activity"; title?: string; text: string; images?: { url: string; name: string }[]; detail?: string; status?: string; exitCode?: number; timestamp?: number; turnId?: string; messageId?: string; sourceUsageId?: string; clientId?: string; delivery?: "pending" | "sent" | "failed" | "cancelled"; activity?: "image" | "read" | "search" | "command" | "skill" | "edit" | "tool" | "model" | "thinking" | "compaction"; paths?: string[]; changes?: { path: string; diff: string }[]; sources?: ResearchSource[]; webSearch?: boolean; toolKey?: string; modelSelection?: string; breakAfter?: boolean; phase?: string };
export type Conversation = { mixed?: boolean; provider: Provider; id: string; title: string; updated: number };
export type LoadImageView = (callId: string, path: string) => Promise<{ url: string; currentFile?: boolean } | null>;
export type Attachment = { id: string; name: string; url?: string; path?: string; selection?: CodeSelection; reference?: ContextReference; context?: string; history?: boolean };
export type TurnSettings = { fastMode?: boolean; codingInstructions?: string; model: string; effort: string; mode: string };
export type AgentConnection = { id: number; refreshBeforeQuery: boolean; request: <T = any>(method: string, params?: unknown) => Promise<T>; respond: (id: string | number, result: unknown, fullAccess?: boolean) => Promise<void>; close: () => Promise<void> };
export async function connectAgent(workspace: string, provider: Provider, onEvent: (event: NativeEvent) => void, profile: "coding" | "research" | "design" = "coding", sessionId?: string, boardId?: string): Promise<AgentConnection> {
  if (!isTauri()) throw new Error("Native coding agents are available in the desktop app.");
  const events = new Channel<NativeEvent>(); events.onmessage = onEvent;
  const { id, modes, claudeRuntime, supportsSteer, supportsFastMode, supportsTurnResult, supportsBrowser, supportsHistory } = await invoke<{ id: number; modes: string[] | null; claudeRuntime: string | null; supportsSteer: boolean; supportsFastMode: boolean; supportsTurnResult: boolean; supportsBrowser: boolean; supportsHistory: boolean }>("agent_connect", { workspace, provider, events, profile, sessionId, boardId });
  return {
    id,
    // Detached workers cache their initial handshake across app updates.
    get refreshBeforeQuery() {
      if (provider !== "claude") return false;
      const { runtime } = providerAccounts.claude.getSnapshot().account;
      return (!!runtime && runtime !== claudeRuntime) || supportsTurnResult === false || supportsFastMode === false || supportsSteer === false ||
        profile === "coding" && (supportsBrowser === false || supportsHistory === false || !modes?.includes("full") || !modes.includes("verify"));
    },
    request: (method, params = {}) => invoke("agent_request", { workspace, connection: id, method, params }),
    respond: (requestId, result, fullAccess) => invoke("agent_respond", { workspace, connection: id, id: requestId, result, fullAccess }),
    close: () => invoke("agent_disconnect", { connection: id }),
  };
}
export function upsertItem(items: AgentItem[], item: AgentItem) {
  const index = items.findIndex(value => value.id === item.id || (item.kind === "user" && !!item.clientId && (value.id === item.clientId || value.clientId === item.clientId)));
  if (index < 0) return [...items, item];
  const previous = items[index];
  const next = items.slice();
  next[index] = {
    ...item, images: item.images ?? previous.images, timestamp: previous.timestamp ?? item.timestamp,
    turnId: item.turnId ?? previous.turnId, messageId: item.messageId ?? previous.messageId,
    ...(previous.followUp && { followUp: true }),
    // A completion can contain just a status after the input and output streamed.
    ...(item.kind === "activity" && previous.kind === "activity" && {
      detail: item.detail || previous.detail, text: item.text || previous.text,
      breakAfter: previous.breakAfter || item.breakAfter,
    }),
  };
  return next;
}
export function optimisticMessage(text: string, attachments: Attachment[], id: string): AgentItem {
  return { id, clientId: id, timestamp: Date.now(), kind: "user", text: displayPrompt(text, attachments), images: attachments.flatMap(file => file.url ? [{ url: file.url, name: file.name }] : []), delivery: "pending" };
}
export function messageDelivery(items: AgentItem[], id: string, delivery: AgentItem["delivery"]) {
  return items.map(item => item.id === id || item.clientId === id ? { ...item, delivery } : item);
}
export function finishActivities(items: AgentItem[], status: string) {
  return items.map(item => item.kind === "activity" && ["running", "inProgress"].includes(item.status ?? "") ? { ...item, status } : item);
}
export function appendItemText(items: AgentItem[], id: string, delta: string, kind: AgentItem["kind"] = "assistant", activity?: AgentItem["activity"]) {
  const item = items.find(value => value.id === id) ?? { id, kind, activity, status: activity ? "running" : undefined, text: "", timestamp: Date.now() };
  return upsertItem(items, { ...item, text: (item.text + delta).slice(-200_000) });
}
export async function imageAttachment(file: File): Promise<Attachment> {
  return { id: crypto.randomUUID(), ...await readAttachmentImage(file) };
}
