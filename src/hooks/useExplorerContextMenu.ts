import { useState } from "react";
import type { FileEntry } from "../services/workspace";
export type ExplorerMenu = { entry: FileEntry; x: number; y: number; trigger: HTMLElement };
export function useExplorerContextMenu() {
  const [menu, setMenu] = useState<ExplorerMenu | null>(null);
  function show(entry: FileEntry, trigger: HTMLElement, x: number, y: number) { setMenu({ entry, trigger, x, y }); }
  function close(restoreFocus = true) { if (restoreFocus) menu?.trigger.focus(); setMenu(null); }
  return { menu, show, close };
}
