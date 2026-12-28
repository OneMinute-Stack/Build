import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import type { Provider } from "../services/chat/native";
import { providerAccounts } from "../services/providerAccounts";

/** For when the browser didn’t open. Claude’s page then shows a code instead of returning to Build. */
export function useSignInLink(provider: Provider, link: string | undefined) {
  const [copied, setCopied] = useState<string>();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<{ link: string; text: string }>();
  // Opening the page again makes a new link. A code and what was wrong with it only fit their own link.
  const isCopied = !!link && copied === link;
  async function copy() {
    if (!link) return;
    setProblem(undefined);
    setCode("");
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
    } catch { setProblem({ link, text: "Couldn’t copy the link. Please try again." }); }
  }
  async function submit() {
    if (!link) return;
    setProblem(undefined);
    try {
      await invoke("claude_login_code", { code });
      setCode("");
      void providerAccounts.claude.refresh().catch(() => {});
    } catch (error) { setProblem({ link, text: String(error) }); }
  }
  const error = link && problem?.link === link ? problem.text : "";
  return { isCopied, takesCode: isCopied && provider === "claude", code, setCode, error, copy, submit };
}
