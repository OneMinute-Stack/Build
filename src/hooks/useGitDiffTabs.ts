import { useState } from "react";
import type { FileTab } from "../services/workspace";
export type GitDiffTab = FileTab & { kind: "diff"; repository: string; path: string; staged: boolean };
export function useGitDiffTabs() {
  const [tabs, setTabs] = useState<GitDiffTab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  function open(repository: string, path: string, staged: boolean) {
    const id = `git-diff:${JSON.stringify([repository, path, staged])}`;
    setTabs(current => current.some(tab => tab.id === id) ? current : [...current, { id, kind: "diff", repository, path, staged, title: `${path.split("/").pop()} (${staged ? "Index" : "Changes"})`, dirty: false, saving: false }]);
    setActive(id);
  }
  function close(id: string) { setTabs(current => current.filter(tab => tab.id !== id)); setActive(current => current === id ? null : current); }
  return { tabs, active, current: tabs.find(tab => tab.id === active), open, select: setActive, close };
}
