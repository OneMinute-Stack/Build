import { useState } from "react";
import { copyChat } from "../services/chat/copiedChats";
import type { Conversation } from "../services/chat/native";
import { useAutoDismiss } from "./useAutoDismiss";

export function useCopyChatContext(workspace: string, chats: Conversation[], onError: (message: string) => void) {
  const [notice, setNotice] = useState("");
  useAutoDismiss(notice, setNotice, 4000);
  async function copy(chat: Conversation) {
    try {
      const token = copyChat(workspace, chats, chat);
      if (!token) throw new Error("Not listed");
      await navigator.clipboard.writeText(token);
      setNotice("Conversation context copied. Paste it into a new chat or Research AI.");
    } catch { onError("Couldn’t copy this conversation’s context. Please try again."); }
  }
  return { notice, copy };
}
