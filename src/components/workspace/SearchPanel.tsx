import { useEffect, useRef, useState } from "react";
import { useWorkspaceSearch } from "../../hooks/useWorkspaceSearch";
import type { useWorkspaceEditor } from "../../hooks/useWorkspaceEditor";
import SearchIcon from "./SearchIcon";
import FileIcon from "./FileIcon";
import "./SearchPanel.css";

type Props = { workspace: string; editor: ReturnType<typeof useWorkspaceEditor>; disabled: boolean; visible: boolean; focusRequest: number };
export default function SearchPanel({ workspace, editor, disabled, visible, focusRequest }: Props) {
  const search = useWorkspaceSearch(workspace, { snapshot: editor.searchSnapshot, replace: editor.replaceSearch }, disabled);
  const input = useRef<HTMLInputElement>(null);
  const [showReplace, setShowReplace] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const locked = disabled || search.replacing;
  const count = search.files.reduce((sum, file) => sum + file.matches.length, 0);
  // Only the explicit Find in Files shortcut should move focus into the query.
  useEffect(() => { if (focusRequest) input.current?.focus(); }, [focusRequest]);
  useEffect(() => { setConfirmAll(false); }, [search.options, search.files]);
  const toggle = (path: string) => setCollapsed(value => { const next = new Set(value); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return <section className="search-panel" aria-label="Search codebase" hidden={!visible}>
    <header className="search-header"><h2>Search</h2><div>
      <button type="button" aria-label={search.busy ? "Cancel search" : "Refresh search"} title={search.busy ? "Cancel search" : "Refresh search"} disabled={locked} onClick={search.busy ? search.cancel : search.refresh}><SearchIcon icon={search.busy ? "close" : "refresh"} /></button>
      <button type="button" aria-label="Clear search" title="Clear search" disabled={locked} onClick={search.clear}><SearchIcon icon="clear" /></button>
      <button type="button" aria-label="Collapse all results" title="Collapse all results" onClick={() => setCollapsed(new Set(search.files.map(file => file.path)))}><SearchIcon icon="collapse" /></button>
    </div></header>
    <div className="search-controls">
      <div className="search-input-row">
        <button className="search-expand" aria-label="Toggle replace" aria-expanded={showReplace} onClick={() => setShowReplace(value => !value)}>{showReplace ? "⌄" : "›"}</button>
        <div className="search-input-box"><input ref={input} aria-label="Search codebase" placeholder="Search" value={search.options.query} disabled={locked} onChange={event => search.update({ query: event.target.value })} onKeyDown={event => { if (event.key === "Enter") search.refresh(); if (event.key === "Escape") search.cancel(); }} />
          <button aria-label="Match case" title="Match case" aria-pressed={search.options.matchCase} disabled={locked} onClick={() => search.update({ matchCase: !search.options.matchCase })}>Aa</button>
          <button className="search-whole-word" aria-label="Match whole word" title="Match whole word" aria-pressed={search.options.wholeWord} disabled={locked} onClick={() => search.update({ wholeWord: !search.options.wholeWord })}>ab</button>
          <button aria-label="Use regular expression" title="Use regular expression" aria-pressed={search.options.regex} disabled={locked} onClick={() => search.update({ regex: !search.options.regex })}>.*</button>
        </div>
      </div>
      {showReplace && <><div className="search-input-row search-replace-row"><div className="search-input-box"><input aria-label="Replace with" placeholder="Replace" value={search.options.replacement} disabled={locked} onChange={event => search.update({ replacement: event.target.value })} /><button aria-label="Preserve case" title="Preserve case" aria-pressed={search.options.preserveCase} disabled={locked} onClick={() => search.update({ preserveCase: !search.options.preserveCase })}>AB</button></div><button aria-label="Replace all results" title="Replace all results" disabled={locked || search.busy || !count} onClick={() => setConfirmAll(true)}><SearchIcon icon="replace" /></button></div><p className="search-help">Open files stay unsaved and undoable. Closed files are saved.</p></>}
      <div className="search-filter-toggle"><button aria-label="Toggle file filters" title="Files to include / exclude" aria-expanded={showFilters} onClick={() => setShowFilters(value => !value)}>•••</button></div>
      {showFilters && <div className="search-filters"><label>Files to include<input aria-label="Files to include" placeholder="e.g. src/**, *.tsx" value={search.options.include} disabled={locked} onChange={event => search.update({ include: event.target.value })} /></label><label>Files to exclude<input aria-label="Files to exclude" value={search.options.exclude} disabled={locked} onChange={event => search.update({ exclude: event.target.value })} /></label><p className="search-help">Comma-separated patterns: *, **, ?. Dependency/build folders excluded by default.</p></div>}
      {confirmAll && <div className="search-confirm" role="alert"><p>Replace {count} matches in {search.files.length} files?</p><button disabled={locked || search.busy} onClick={() => { setConfirmAll(false); void search.replace(); }}>Replace all</button><button onClick={() => setConfirmAll(false)}>Cancel</button></div>}
    </div>
    {search.error && <p className="search-error" role="alert">{search.error}</p>}
    {(search.options.query || search.replacing) && <p className="search-summary" role="status">{search.replacing ? "Replacing…" : search.status || (search.busy ? "Searching…" : "No results.")}</p>}
    <div className="search-results" aria-busy={search.busy || search.replacing}>
      {search.files.map(file => <div className="search-result-file" key={file.path}>
        <div className="search-file-heading"><button aria-expanded={!collapsed.has(file.path)} title={file.path} onClick={() => toggle(file.path)}><span>{collapsed.has(file.path) ? "›" : "⌄"}</span><FileIcon name={file.path.split("/").pop()!} /><span className="search-file-path">{file.path}</span><span className="search-count">{file.matches.length}</span></button>{showReplace && <button aria-label={`Replace matches in ${file.path}`} title="Replace in file" disabled={locked || search.busy} onClick={() => void search.replace(file)}><SearchIcon icon="replace" /></button>}</div>
        {!collapsed.has(file.path) && file.matches.map(match => <div className="search-result-row" key={`${match.start}:${match.end}`}><button className="search-result" disabled={locked} title={`${file.path}:${match.line}:${match.column}`} onClick={() => void editor.open(file.path, { startLineNumber: match.line, startColumn: match.column, endLineNumber: match.endLine, endColumn: match.endColumn })}><span className="search-line-number">{match.line}</span><span className="search-preview">{match.preview.slice(0, match.highlightStart)}<mark>{match.preview.slice(match.highlightStart, match.highlightEnd) || "▏"}</mark>{match.preview.slice(match.highlightEnd)}</span></button>{showReplace && <button className="search-replace-match" aria-label={`Replace match at ${file.path}:${match.line}:${match.column}`} title="Replace match" disabled={locked || search.busy} onClick={() => void search.replace(file, match)}><SearchIcon icon="replace" /></button>}</div>)}
      </div>)}
    </div>
  </section>;
}
