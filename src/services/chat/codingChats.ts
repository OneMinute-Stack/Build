import type { LoadConversations } from "./conversationReference";
import type { Conversation } from "./native";

/** Chats that can be added to a message. `open` runs when the user opens the list. */
export type ChatList = { chats: Conversation[]; cursor: string | null; loading: boolean; more: () => void; open?: () => void };
export type CodingChats = ChatList & { read: LoadConversations };
export type CodingChatStore = ReturnType<typeof codingChatStore>;

// The Coding Agent's chats, for Research AI. Only the Coding Agent's own
// connections can list and read them, so Research AI goes through its chat.
export function codingChatStore() {
  let chats: CodingChats | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => chats,
    set(next?: CodingChats) { chats = next; for (const listener of listeners) listener(); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
