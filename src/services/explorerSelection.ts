import type { DirectoryState } from "../hooks/useFileTree";
import type { FileEntry } from "./workspace";

export function visibleEntries(directories: Record<string, DirectoryState>, expanded: Set<string>, root: string) {
  const rows: FileEntry[] = [];
  function visit(path: string) {
    for (const entry of directories[path]?.entries ?? []) {
      rows.push(entry);
      if (entry.directory && expanded.has(entry.path)) visit(entry.path);
    }
  }
  visit(root);
  return rows;
}

export function selectionRange(rows: FileEntry[], anchor: string | null, target: FileEntry) {
  const start = rows.findIndex(row => row.path === anchor);
  const end = rows.findIndex(row => row.path === target.path);
  if (start < 0 || end < 0) return [target];
  return rows.slice(Math.min(start, end), Math.max(start, end) + 1);
}

// Tree order puts each selected folder immediately before its selected descendants.
export function operationRoots(rows: FileEntry[]) {
  let parent: string | undefined;
  return rows.filter(row => {
    if (parent && row.path.startsWith(parent)) return false;
    parent = row.directory ? row.path + "/" : undefined;
    return true;
  });
}
