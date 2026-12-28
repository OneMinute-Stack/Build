import { useInlineEditDismiss } from "../../hooks/useInlineEditDismiss";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { useFileTree } from "../../hooks/useFileTree";
import ExplorerToolbar from "./ExplorerToolbar";
import { useExplorerActions } from "../../hooks/useExplorerActions";
import { useExplorerContextMenu } from "../../hooks/useExplorerContextMenu";
import type { EntryMutation, FileEntry } from "../../services/workspace";
import ExplorerContextMenu, { type ExplorerAction } from "./ExplorerContextMenu";
import EntryDialog from "./EntryDialog";
import HomeIcon from "../home/HomeIcon";
import FileIcon from "./FileIcon";

const rowIndent = (level: number) => 12 + (level - 1) * 14;

export default function Explorer({ workspace, name, active, onOpen, disabled, onMutation, onTerminal, refreshToken = 0 }: { refreshToken?: number; workspace: string; name: string; active: string | null; onOpen: (path: string) => void; disabled: boolean; onMutation: EntryMutation; onTerminal: (path: string) => void }) {
  const tree = useFileTree(workspace);
  const createInput = useInlineEditDismiss<HTMLInputElement>(!!tree.draft, tree.cancelCreate);
  const refreshTree = useRef(tree.refresh); refreshTree.current = tree.refresh;
  useEffect(() => { if (refreshToken) refreshTree.current(); }, [refreshToken]);
  const context = useExplorerContextMenu();
  const actions = useExplorerActions(workspace, tree, onMutation, onTerminal);
  const root: FileEntry = { name, path: "", directory: true };
  function showMenu(entry: FileEntry, target: HTMLElement, x: number, y: number) {
    if (disabled || tree.creating) return;
    if (!tree.selectedPaths.has(entry.path)) tree.setSelected(entry);
    context.show(entry, target, x, y);
  }
  function shortcut(event: KeyboardEvent<HTMLElement>, entry: FileEntry) {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const modifier = mac ? event.metaKey : event.ctrlKey;
    const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
    let action: ExplorerAction | undefined;
    if (modifier && event.altKey && key === "c") action = event.shiftKey ? "copy-relative" : "copy-path";
    else if (modifier && event.altKey && key === "r") action = "reveal";
    else if (modifier && !event.altKey && !event.shiftKey) action = key === "x" ? "cut" : key === "c" ? "copy" : key === "v" ? "paste" : mac && key === "backspace" ? "delete" : undefined;
    else if (!modifier && !event.altKey && !event.shiftKey) action = key === "f2" || (mac && key === "enter") ? "rename" : !mac && key === "delete" ? "delete" : undefined;
    if (!action) return false;
    event.preventDefault();
    event.stopPropagation();
    if (disabled || tree.creating || (action === "paste" && !actions.clipboard)) return true;
    if (!entry.path && !["paste", "reveal", "copy-path", "copy-relative"].includes(action)) return true;
    if (context.menu) context.close();
    void actions.action(action, entry);
    return true;
  }
  function rowEntry(row: HTMLElement) {
    return tree.directories[row.dataset.parent ?? ""]?.entries?.find(entry => entry.path === row.dataset.path);
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement) return;
    if (disabled || tree.creating) return;
    const entry = rowEntry(target) ?? root;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const rect = target.getBoundingClientRect(); showMenu(entry, target, rect.left + 20, rect.bottom); return;
    }
    if (shortcut(event, entry)) return;

    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const index = items.indexOf(target);
    let next = index;
    if (event.key === "ArrowDown") next = Math.min(items.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "ArrowRight") {
      if (target.getAttribute("aria-expanded") === "false") target.click(); else next = Math.min(items.length - 1, index + 1);
    } else if (event.key === "ArrowLeft") {
      if (target.getAttribute("aria-expanded") === "true") target.click();
      else { const parent = target.dataset.parent; next = items.findIndex(item => item.dataset.path === parent); }
    } else return;
    event.preventDefault();
    const row = items[next];
    if (!row || (next === index && (event.key === "ArrowLeft" || event.key === "ArrowRight"))) return;
    const destination = rowEntry(row);
    if (!destination) return;
    row.focus();
    if (event.shiftKey) tree.extendSelection(destination, entry.path || active);
    else tree.setSelected(destination);
  }
  function children(path: string, level: number) {
    const state = tree.directories[path];
    if (state?.error) return <div className="explorer-error"><span>{state.error}</span><button onClick={() => tree.load(path)}>Retry</button></div>;
    if (!state?.entries) return <>{creation(path, level)}<p className="explorer-hint" role="status">Loading…</p></>;
    if (!state.entries.length) return tree.draft?.parent === path ? creation(path, level) : <p className="explorer-hint">Empty folder</p>;
    const rows = state.entries.map(entry => {
      const selected = tree.selected ? tree.selectedPaths.has(entry.path) : active === entry.path;
      return <div key={entry.path} role="none">
        <button disabled={disabled} role="treeitem" aria-level={level} aria-expanded={entry.directory ? tree.expanded.has(entry.path) : undefined}
          aria-selected={selected} data-path={entry.path} data-parent={path} title={entry.path}
          style={{ paddingLeft: rowIndent(level) }}
          className={`tree-item ${selected ? "selected" : ""} ${actions.cutPaths.has(entry.path) ? "cut-entry" : ""}`}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); showMenu(entry, event.currentTarget, event.clientX, event.clientY); }}
          onClick={event => {
            event.currentTarget.focus();
            if (event.shiftKey) { tree.extendSelection(entry, active); return; }
            tree.setSelected(entry);
            if (entry.directory) tree.toggle(entry.path); else onOpen(entry.path);
          }}>
          <span className="tree-chevron">{entry.directory ? tree.expanded.has(entry.path) ? "⌄" : "›" : ""}</span>
          {entry.directory ? <HomeIcon icon="folder" /> : <FileIcon name={entry.name} />}
          <span>{entry.name}</span>
        </button>
        {entry.directory && tree.expanded.has(entry.path) && <div role="group">{children(entry.path, level + 1)}</div>}
      </div>;
    });
    const draft = creation(path, level);
    if (draft) {
      const firstFile = state.entries.findIndex(entry => !entry.directory);
      rows.splice(tree.draft?.directory ? 0 : firstFile < 0 ? rows.length : firstFile, 0, draft);
    }
    return rows;
  }
  function creation(path: string, level: number) {
    if (tree.draft?.parent !== path) return null;
    const label = tree.draft.directory ? "Folder name" : "File name";
    return <form className="explorer-create" key={`${path}:${tree.draft.directory}`} style={{ paddingLeft: rowIndent(level) }} onSubmit={async event => {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get("name") ?? "");
      const entry = await tree.submitCreate(name);
      if (entry && !entry.directory) onOpen(entry.path);
    }}>
      <span className="tree-chevron" aria-hidden="true" />
      {tree.draft.directory ? <HomeIcon icon="folder" /> : <FileIcon name="" />}
      <input ref={createInput} name="name" onBlur={tree.cancelCreate} aria-label={label} readOnly={tree.creating} disabled={disabled} autoComplete="off" spellCheck={false} aria-invalid={!!tree.createError} aria-describedby={tree.createError ? "explorer-create-error" : undefined} onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") { event.preventDefault(); tree.cancelCreate(); }
      }} />
      {tree.createError && <span id="explorer-create-error" role="alert">{tree.createError}</span>}
    </form>;
  }
  return <>
    <div className="explorer-project-row">
      <button className="explorer-project" title={workspace} disabled={disabled} onKeyDown={keyboard} onFocus={() => tree.setSelected(null)} onContextMenu={event => { event.preventDefault(); showMenu(root, event.currentTarget, event.clientX, event.clientY); }} onClick={() => tree.setSelected(null)}>{name}</button>
      <ExplorerToolbar disabled={tree.creating || disabled} onNewFile={() => tree.startCreate(false)} onNewFolder={() => tree.startCreate(true)} onRefresh={tree.refresh} onCollapse={tree.collapseAll} />
    </div>
    {actions.error && <div className="explorer-error" role="alert">{actions.error}<button onClick={() => actions.setError("")}>Dismiss</button></div>}
    <div className="file-tree" role="tree" aria-label="Project files" aria-multiselectable="true" onKeyDown={keyboard}>{children("", 1)}</div>
    {context.menu && !disabled && <ExplorerContextMenu multiple={tree.selectedEntries.length > 1} menu={context.menu} canPaste={!!actions.clipboard} onShortcut={event => shortcut(event, context.menu!.entry)} onClose={() => context.close()} onAction={action => { const entry = context.menu!.entry; context.close(false); void actions.action(action, entry); }} />}
    {actions.dialog && <EntryDialog entries={actions.dialog.entries} mode={actions.dialog.mode} error="" busy={disabled} onCancel={actions.cancel} onSubmit={actions.submit} />}
  </>;
}
