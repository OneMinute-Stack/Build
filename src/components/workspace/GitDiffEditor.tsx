import { useEffect, useRef, useState } from "react";
import { useEditorTypography } from "../../hooks/useEditorTypography";
import { readPreferences } from "../../services/settings/preferences";
import { editorTypography, monaco } from "../../services/monaco";
import { gitDiff, type GitDiff } from "../../services/git";
import type { GitDiffTab } from "../../hooks/useGitDiffTabs";
import "./SourceControlPanel.css";
export default function GitDiffEditor({ workspace, tab, revision }: { workspace: string; tab: GitDiffTab; revision: number }) {
  const typography = useEditorTypography();
  const diff = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  useEffect(() => { diff.current?.updateOptions(typography); }, [typography]);
  const host = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<GitDiff | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let disposed = false;
    let editor: monaco.editor.IStandaloneDiffEditor | undefined;
    let original: monaco.editor.ITextModel | undefined, modified: monaco.editor.ITextModel | undefined;
    setLoading(true); setError(""); setData(null);
    void gitDiff(workspace, tab.repository, tab.path, tab.staged).then(result => {
      if (disposed) return;
      setData(result);
      if (result.message) return;
      const id = crypto.randomUUID();
      original = monaco.editor.createModel(result.original, undefined, monaco.Uri.from({ scheme: "git-original", authority: id, path: `/${tab.path}` }));
      modified = monaco.editor.createModel(result.modified, undefined, monaco.Uri.from({ scheme: "git-modified", authority: id, path: `/${tab.path}` }));
      editor = monaco.editor.createDiffEditor(host.current!, { automaticLayout: true, readOnly: true, originalEditable: false, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, ...editorTypography(readPreferences()), minimap: { enabled: false }, scrollBeyondLastLine: false, ariaLabel: `Diff for ${tab.path}` });
      diff.current = editor;
      editor.setModel({ original, modified });
    }).catch(cause => { if (!disposed) setError(String(cause)); }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; diff.current = null; editor?.dispose(); original?.dispose(); modified?.dispose(); };
  }, [workspace, tab.repository, tab.path, tab.staged, revision]);
  return <div className="git-diff-view"><div className="git-diff-heading"><span title={tab.repository}>{tab.path}</span><span>{data ? `${data.originalLabel} ↔ ${data.modifiedLabel}` : "Changes"} · Read-only{!tab.staged && " · Saved files"}</span></div><div className="git-diff-content"><div ref={host} className="monaco-host monaco-component" />{(loading || error || data?.message) && <p className="git-diff-message" role="status">{loading ? "Loading diff…" : error || data?.message}</p>}</div></div>;
}
