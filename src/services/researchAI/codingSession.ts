import type { AgentItem, Provider } from "../chat/native";
import { withoutMentions } from "../chat/workspaceContext";

export const startCodingTool = "research_start_coding_session";
export type CodingSession = { provider: Provider; id: string };
export type StartCodingSession = (prompt: string, provider: Provider | undefined, signal: AbortSignal) => Promise<CodingSession>;

export const codingSessionUrl = ({ provider, id }: CodingSession) => `#coding/${provider}/${id}`;
export function codingSessionFrom(url: string): CodingSession | undefined {
  const match = /^#coding\/(codex|claude)\/([\w-]{1,64})$/.exec(url);
  return match ? { provider: match[1] as Provider, id: match[2] } : undefined;
}

// A chat called “Ask the coding agent to fix it” is not a request when it is mentioned.
const words = (value: string) => withoutMentions(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** Research AI reads web pages. Only the user may start a coding session, so it has to quote them. */
export function askedByUser(request: string, userText = "") {
  const quote = words(request);
  return !!quote && words(userText).includes(quote);
}

/** Sessions that were started without a link in the answer, by the tool call that started them. */
export function unlinkedCodingSessions(items: AgentItem[]) {
  const sessions = new Map<string, CodingSession>();
  for (const item of items) {
    if (item.toolKey !== `dynamic:${startCodingTool}` || item.status === "failed") continue;
    try {
      const session = codingSessionFrom(JSON.parse(item.text).sessionUrl);
      if (session && !items.some(other => other.kind === "assistant" && other.text.includes(codingSessionUrl(session)))) sessions.set(item.id, session);
    } catch { /* Still running, or not an answer from Build. */ }
  }
  return sessions;
}
