import { useMemo, useState } from "react";
import type { useFileTree } from "./useFileTree";
import { copyEntryPaths, pasteEntry, renameEntry, revealEntry, trashEntry, type EntryMutation, type FileEntry } from "../services/workspace";
import { operationRoots } from "../services/explorerSelection";
import type { ExplorerAction } from "../components/workspace/ExplorerContextMenu";

export function useExplorerActions(workspace: string, tree: ReturnType<typeof useFileTree>, mutate: EntryMutation, openTerminal: (path: string) => void) {
  const [clipboard, setClipboard] = useState<{ entries: FileEntry[]; cut: boolean } | null>(null);
  const cutPaths = useMemo(() => new Set(clipboard?.cut ? clipboard.entries.map(item => item.path) : []), [clipboard]);
  const [dialog, setDialog] = useState<{ entries: FileEntry[]; mode: "rename" | "delete" } | null>(null);
  const [error, setError] = useState("");
  async function action(type: ExplorerAction, entry: FileEntry) {
    setError("");
    const selected = tree.selectedPaths.has(entry.path) ? tree.selectedEntries : [entry];
    try {
      if (type === "new-file" || type === "new-folder") tree.startCreate(type === "new-folder", entry);
      else if (type === "terminal") openTerminal(entry.directory ? entry.path : entry.path.split("/").slice(0, -1).join("/"));
      else if (type === "rename" && selected.length === 1) setDialog({ entries: [entry], mode: type });
      else if (type === "delete") setDialog({ entries: operationRoots(selected), mode: type });
      else if (type === "cut" || type === "copy") setClipboard({ entries: operationRoots(selected), cut: type === "cut" });
      else if (type === "reveal") await revealEntry(workspace, entry.path);
      else if (type === "copy-path" || type === "copy-relative") await copyEntryPaths(workspace, selected.map(item => item.path), type === "copy-relative");
      else if (type === "paste" && clipboard) {
        const parent = entry.directory ? entry.path : entry.path.split("/").slice(0, -1).join("/");
        if (clipboard.entries.some(item => parent === item.path || parent.startsWith(item.path + "/"))) {
          setError("Cannot paste a folder into itself.");
          return;
        }
        const result = await mutate(clipboard.entries, item => pasteEntry(workspace, item.path, parent, clipboard.cut), !clipboard.cut);
        if (result !== undefined) {
          if (clipboard.cut) setClipboard(null);
          await tree.reloadAfterMutation(result);
        }
      }
    } catch (cause) {
      if (type === "paste") {
        if (clipboard?.cut) setClipboard(null);
        tree.refresh();
      }
      setError(String(cause));
    }
  }
  async function submit(name: string) {
    if (!dialog) return;
    const { entries, mode } = dialog;
    setDialog(null);
    setError("");
    try {
      if (mode === "rename" && name === entries[0].name) return;
      const result = await mutate(entries, async entry => {
        if (mode === "rename") return renameEntry(workspace, entry.path, name);
        await trashEntry(workspace, entry.path);
        return null;
      });
      if (result !== undefined) {
        if (clipboard?.entries.some(item => entries.some(entry => item.path === entry.path || item.path.startsWith(entry.path + "/")))) setClipboard(null);
        await tree.reloadAfterMutation(result);
      }
    } catch (cause) { tree.refresh(); setError(String(cause)); }
  }
  return { clipboard, cutPaths, dialog, error, setError, action, submit, cancel: () => setDialog(null) };
}
