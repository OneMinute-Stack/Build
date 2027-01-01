import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { CodingChatStore } from "../services/chat/codingChats";
import type { useAgentSession } from "./useAgentSession";

const never = () => () => {};
const none = () => undefined;

/** The coding chats that Research AI can add to a message. */
export function useCodingChats(store?: CodingChatStore) {
  return useSyncExternalStore(store?.subscribe ?? never, store?.get ?? none);
}

/** Offers the Coding Agent's chats to Research AI, also while its own chat is hidden. */
export function useShareCodingChats(store: CodingChatStore | undefined, agent: ReturnType<typeof useAgentSession>) {
  const { history: chats, historyCursor: cursor, historyLoading: loading, loadHistory, references: read } = agent;
  const shared = useMemo(() => read && {
    chats, cursor, loading, read,
    more: () => void loadHistory(true),
    open: () => void loadHistory(false, true),
  }, [chats, cursor, loading, loadHistory, read]);
  useEffect(() => store?.set(shared), [store, shared]);
  useEffect(() => () => store?.set(undefined), [store]);
}
