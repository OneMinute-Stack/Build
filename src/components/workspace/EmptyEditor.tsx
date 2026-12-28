export default function EmptyEditor() {
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  return <div className="editor-empty">
    <svg className="editor-empty-logo" viewBox="6.25 2.25 19.5 27.5" role="img" aria-label="OneMinute Build">
      <path d="M13 3L7 15H14L10 29L25 13H17L23 3H13Z" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
    <dl className="editor-empty-shortcuts">
      <div><dt>Toggle Explorer</dt><dd><kbd>{modifier}</kbd><kbd>B</kbd></dd></div>
      <div><dt>Open a project</dt><dd><kbd>{modifier}</kbd><kbd>O</kbd></dd></div>
    </dl>
  </div>;
}
