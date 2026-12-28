import { invoke } from "@tauri-apps/api/core";
import { earlierHistory } from "../chat/conversationHistory";
import type { AgentConnection, AgentItem, Provider } from "../chat/native";

export async function downloadResearchConversation(connection: AgentConnection, threadId: string, currentItems: AgentItem[], cursor: string | null, assistantName = "Research AI", provider: Provider = "codex") {
  // Include history that has not been loaded into the transcript yet, without changing the UI.
  const { items } = await earlierHistory(connection, provider, threadId, { items: currentItems }, cursor);
  const text = items.filter(item => (item.kind === "user" || item.kind === "assistant") && item.text.trim())
    .map(item => `${item.kind === "user" ? "You" : assistantName}:\n${item.text}`).join("\n\n") + "\n";
  await invoke("research_download_conversation", { text, conversationId: threadId });
}
