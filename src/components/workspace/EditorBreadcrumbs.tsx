import { Fragment, type KeyboardEvent, type ReactNode } from "react";
import { useFileTree } from "../../hooks/useFileTree";
import { useBreadcrumbPicker } from "../../hooks/useBreadcrumbPicker";
import FileIcon from "./FileIcon";
import HomeIcon from "../home/HomeIcon";

function BreadcrumbTree({ workspace, parent, selected, onOpen }: { workspace: string; parent: string; selected: string; onOpen: (path: string) => void }) {
  const tree = useFileTree(workspace, parent);
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')];
    const index = items.indexOf(target as HTMLButtonElement);
    let next = index;
    if (event.key === "ArrowDown") next = Math.min(items.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "ArrowRight") {
      if (target.getAttribute("aria-expanded") === "false") target.click();
      else next = Math.min(items.length - 1, index + 1);
    } else if (event.key === "ArrowLeft") {
      if (target.getAttribute("aria-expanded") === "true") target.click();
      else next = items.findIndex(item => item.dataset.path === target.dataset.parent);
    } else return;
    event.preventDefault(); event.stopPropagation(); items[next]?.focus();
  }
  function children(path: string, level: number) {
    const state = tree.directories[path];
    if (state?.error) return <div className="explorer-error" role="alert">{state.error}<button onClick={() => tree.load(path)}>Retry</button></div>;
    if (!state?.entries) return <p className="explorer-hint" role="status">Loading…</p>;
    if (!state.entries.length) return <p className="explorer-hint">Empty folder</p>;
    return state.entries.map(entry => <div role="none" key={entry.path}>
      <button role="treeitem" aria-level={level} aria-selected={entry.path === selected} aria-expanded={entry.directory ? tree.expanded.has(entry.path) : undefined}
        data-path={entry.path} data-parent={path} className={`tree-item ${entry.path === selected ? "selected" : ""}`} style={{ paddingLeft: 8 + (level - 1) * 14 }}
        onClick={() => entry.directory ? tree.toggle(entry.path) : onOpen(entry.path)}>
        <span className="tree-chevron">{entry.directory ? tree.expanded.has(entry.path) ? "⌄" : "›" : ""}</span>
        {entry.directory ? <HomeIcon icon="folder" /> : <FileIcon name={entry.name} />}<span>{entry.name}</span>
      </button>
      {entry.directory && tree.expanded.has(entry.path) && <div role="group">{children(entry.path, level + 1)}</div>}
    </div>);
  }
  return <div role="tree" aria-label="Browse folder" onKeyDown={keyboard}>{children(parent, 1)}</div>;
}

export default function EditorBreadcrumbs({ workspace, path, onOpen, disabled, actions }: { workspace: string; path: string; onOpen: (path: string) => void; disabled: boolean; actions?: ReactNode }) {
  const { host, picker, toggle, close } = useBreadcrumbPicker();
  const parts = path.split("/");
  return <nav ref={host} className="editor-breadcrumb" aria-label="File path">
    <div className="breadcrumb-segments">{parts.map((part, index) => {
      const entryPath = parts.slice(0, index + 1).join("/");
      return <Fragment key={entryPath}>{index > 0 && <span aria-hidden="true">›</span>}<button disabled={disabled} aria-haspopup="tree" aria-expanded={picker?.path === entryPath} title={entryPath} onClick={event => toggle(entryPath, event.currentTarget)}>
        {index === parts.length - 1 && <FileIcon name={part} />}{part}
      </button></Fragment>;
    })}</div>
    {actions}
    {picker && !disabled && <div className="breadcrumb-picker" style={{ left: picker.left }}>
      <BreadcrumbTree key={picker.path} workspace={workspace} parent={picker.parent} selected={picker.path} onOpen={file => { close(); onOpen(file); }} />
    </div>}
  </nav>;
}
