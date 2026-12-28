import { useState } from "react";
import type { useSourceControl } from "../../hooks/useSourceControl";
import { useModalDialog } from "../../hooks/useModalDialog";
import { isStaged, isUnstaged, workspaceGitPath, type GitChange, type GitRequest } from "../../services/git";
import RepositorySelect from "./RepositorySelect";
import FileIcon from "./FileIcon";
import SearchIcon from "./SearchIcon";
import "./SourceControlPanel.css";

type Controller = ReturnType<typeof useSourceControl>;
type Props = { workspace: string; control: Controller; disabled: boolean; onDiff: (repository: string, path: string, staged: boolean) => void; onOpen: (path: string) => void };
function ConfirmGitOperation({ request, onCancel, onConfirm }: { request: GitRequest; onCancel: () => void; onConfirm: () => void }) {
  const ref = useModalDialog();
  return <dialog ref={ref} className="unsaved-dialog" aria-labelledby="git-confirm-title" onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id="git-confirm-title">{request.action === "switch" ? `Switch to ${request.branch}?` : "Pull incoming changes?"}</h2>
    <p>This updates files in your working tree. Unsaved editor changes must be saved first. Git will refuse changes that would overwrite local work.</p>
    {request.action === "pull" && <p>Only fast-forward updates are allowed. Diverged branches will need to be resolved using Git.</p>}
    <div className="unsaved-actions"><button onClick={onCancel}>Cancel</button><button className="primary" onClick={onConfirm}>{request.action === "switch" ? "Switch branch" : "Pull"}</button></div>
  </dialog>;
}
export default function SourceControlPanel({ workspace, control, disabled, onDiff, onOpen }: Props) {
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [collapsed, setCollapsed] = useState({ staged: false, changes: false });
  const [confirmation, setConfirmation] = useState<GitRequest | null>(null);
  const { status, repository } = control;
  const message = repository ? messages[repository] ?? "" : "";
  const locked = disabled || !!control.working || control.loading;
  const staged = status?.changes.filter(isStaged) ?? [];
  const unstaged = status?.changes.filter(isUnstaged) ?? [];
  async function commit() {
    if (locked || !repository || !message.trim() || !staged.length) return;
    if (await control.run({ action: "commit", message })) setMessages(current => ({ ...current, [repository]: "" }));
  }
  function group(files: GitChange[], index: boolean) {
    const key = index ? "staged" : "changes";
    return <section className="scm-group" aria-label={index ? "Staged changes" : "Changes"}>
      <div className="scm-group-heading"><button aria-expanded={!collapsed[key]} onClick={() => setCollapsed(value => ({ ...value, [key]: !value[key] }))}><span>{collapsed[key] ? "›" : "⌄"}</span>{index ? "Staged changes" : "Changes"}<span className="scm-count">{files.length}</span></button><button title={index ? "Unstage all changes" : "Stage all changes"} aria-label={index ? "Unstage all changes" : "Stage all changes"} disabled={locked || !files.length} onClick={() => void control.run({ action: index ? "unstage" : "stage", paths: files.map(file => file.path) })}>{index ? "−" : "+"}</button></div>
      {!collapsed[key] && files.map(file => {
        const name = file.path.split("/").pop()!;
        const folder = file.path.slice(0, -(name.length + 1));
        const openPath = repository ? workspaceGitPath(workspace, repository, file.path) : null;
        const code = file.conflict ? "!" : index ? file.index : file.worktree === "?" ? "U" : file.worktree;
        return <div className="scm-file" key={file.path}>
          <button className="scm-file-open" title={`${file.originalPath ? `${file.originalPath} → ` : ""}${file.path}${file.conflict ? " (conflict)" : ""}`} disabled={locked} onClick={() => { if (repository) onDiff(repository, file.path, index); }}><FileIcon name={name} /><span className="scm-file-copy"><span>{name}</span>{folder && <small>{folder}</small>}</span></button>
          {file.conflict && openPath && <button className="scm-file-action" aria-label={`Open ${file.path} to resolve conflicts`} title="Open file to resolve conflicts" disabled={locked} onClick={() => onOpen(openPath)}>↗</button>}
          <button className="scm-file-action" aria-label={`${index ? "Unstage" : "Stage"} ${file.path}`} title={index ? "Unstage changes" : "Stage changes"} disabled={locked} onClick={() => void control.run({ action: index ? "unstage" : "stage", paths: [file.path] })}>{index ? "−" : "+"}</button>
          <span className={`scm-file-status${code === "A" || code === "U" ? " scm-added" : ""}`} title={file.conflict ? "Merge conflict" : code === "U" ? "Untracked" : code === "M" ? "Modified" : code === "A" ? "Added" : code === "D" ? "Deleted" : "Renamed"}>{code}</span>
        </div>;
      })}
    </section>;
  }
  return <section className="scm-panel" aria-label="Source Control" aria-busy={!!control.working || control.loading}>
    <header className="scm-header"><h2>Source Control</h2><button aria-label="Refresh Source Control" title="Refresh repositories and changes" disabled={locked} onClick={control.refresh}><SearchIcon icon="refresh" /></button></header>
    {control.repositories.length > 1 && <RepositorySelect repositories={control.repositories} value={repository} disabled={locked} onChange={path => void control.select(path)} />}
    {control.error && <p className="scm-message scm-error" role="alert">{control.error}</p>}
    {control.loading && <p className="scm-message" role="status">Refreshing repository…</p>}
    {control.loaded && !control.loading && !control.repositories.length && !control.error && <div className="scm-empty"><p>No Git repository was found in this workspace.</p><button className="scm-primary" disabled={locked} onClick={() => void control.run({ action: "init" })}>Initialize Repository</button></div>}
    {status && <>
      <div className="scm-branch-row"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="18" r="3" /><circle cx="18" cy="6" r="3" /><path d="M6 3v12m3 3a9 9 0 0 0 9-9" /></svg><select aria-label="Current branch" title={status.detached ? "Detached HEAD" : "Switch branch"} disabled={locked || !status.branches.length} value={status.branch} onChange={event => { if (event.target.value !== status.branch) setConfirmation({ action: "switch", branch: event.target.value }); }}>{!status.branches.includes(status.branch) && <option value={status.branch}>{status.branch}{status.detached ? " (detached)" : " (new)"}</option>}{status.branches.map(branch => <option key={branch} value={branch}>{branch}</option>)}</select><button aria-label="Pull" title={status.upstream ? `Pull from ${status.upstream}` : "Pull (no upstream configured)"} disabled={locked || !status.upstream} onClick={() => setConfirmation({ action: "pull" })}>↓ {status.behind}</button><button aria-label="Push" title={status.upstream ? `Push to ${status.upstream}` : "Publish branch"} disabled={locked || status.detached || status.unborn} onClick={() => void control.run({ action: "push" })}>↑ {status.ahead}</button></div>
      <div className="scm-commit"><textarea aria-label="Commit message" placeholder="Commit message" rows={3} maxLength={100000} disabled={locked} value={message} onChange={event => { if (repository) setMessages(value => ({ ...value, [repository]: event.target.value })); }} onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); void commit(); } }} /><button className="scm-primary" disabled={locked || !message.trim() || !staged.length || status.changes.some(file => file.conflict)} onClick={() => void commit()}>✓ Commit</button></div>
      {group(staged, true)}{group(unstaged, false)}
      {!status.changes.length && <p className="scm-message">No changes. Working tree is clean.</p>}
    </>}
    {(control.working || control.notice) && <p className="scm-message" role="status">{control.working ? `Running Git ${control.working}…` : control.notice}</p>}
    {confirmation && <ConfirmGitOperation request={confirmation} onCancel={() => setConfirmation(null)} onConfirm={() => { const request = confirmation; setConfirmation(null); void control.run(request); }} />}
  </section>;
}
