import { chatSources, contextOptions, type ContextReference } from "./workspaceContext.ts";
import type { Conversation } from "./native";

type CopiedChat = { token: string; reference: ContextReference };
// What the user copied from the session list in this window. Text from anywhere
// else can look the same, so only these names pick a chat when they are pasted.
const copied = new Map<string, CopiedChat>();
const key = (workspace: string, token: string) => workspace + "\n" + token;

// The same name that @Context lists for this chat.
export function copyChat(workspace: string, chats: Conversation[], chat: Conversation) {
  const id = chat.provider + ":" + chat.id;
  const { token, reference } = contextOptions({ Research: [], Designs: [], Browser: [], Context: chatSources(chats) }, "Context", "")
    .find(option => option.reference?.id === id) ?? {};
  if (!token || !reference) return;
  copied.set(key(workspace, token), { token, reference });
  return token;
}

// A chat that was deleted since, or is the one being written in, is not picked.
export function pastedChat(workspace: string, text: string, chats: Conversation[]) {
  const chat = copied.get(key(workspace, text.trim()));
  return chat && chats.some(({ provider, id }) => provider + ":" + id === chat.reference.id) ? chat : undefined;
}
