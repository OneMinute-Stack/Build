import { useRef, useState } from "react";
import type { EntryMutation, FileEntry } from "../services/workspace";
import type { useWorkspaceEditor } from "./useWorkspaceEditor";
export function useWorkspaceFileOperations(editor: ReturnType<typeof useWorkspaceEditor>, confirm: (paths: string[]) => Promise<boolean>) {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run: EntryMutation = async (entries, operation, copying = false) => {
    if (lock.current || editor.tabs.some(tab => tab.saving)) return;
    lock.current = true;
    try {
      const under = (path: string, source: string) => path === source || path.startsWith(source + "/");
      const affected = copying ? [] : editor.tabs.filter(tab => entries.some(entry => under(tab.id, entry.path)));
      if (!await confirm(affected.filter(tab => tab.dirty).map(tab => tab.id))) return;
      setBusy(true);
      editor.setReadOnly(true);
      await editor.waitForReads();
      const changed = new Map<string, FileEntry | null>();
      let result: FileEntry | null = null;
      try {
        for (const entry of entries) {
          result = await operation(entry);
          if (!copying && result?.path !== entry.path) changed.set(entry.path, result);
        }
      } finally {
        // If a later item fails, reconcile only the paths that actually changed.
        if (changed.size) {
          const sources = [...changed.keys()];
          editor.closeUnder(sources);
          let active: string | undefined;
          for (const tab of affected) {
            const source = sources.find(path => under(tab.id, path));
            const destination = source && changed.get(source);
            if (!source || !destination) continue;
            const path = destination.path + tab.id.slice(source.length);
            await editor.open(path);
            if (tab.id === editor.active) active = path;
          }
          if (active) editor.activate(active);
        }
      }
      return result;
    } finally { editor.setReadOnly(false); lock.current = false; setBusy(false); }
  };
  return { busy, run };
}
