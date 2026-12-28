type Action = "file" | "folder" | "refresh" | "collapse";
function ToolbarIcon({ action }: { action: Action }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {action === "file" && <><path d="M13 3H5v18h7M13 3l5 5h-5V3M18 11v10m-5-5h10" /></>}
    {action === "folder" && <><path d="M21 10V7H11L9 4H3v16h9M18 12v10m-5-5h10" /></>}
    {action === "refresh" && <><path d="M20 5v6h-6M20 11a8 8 0 1 0-1 7" /></>}
    {action === "collapse" && <><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M7 21h12a2 2 0 0 0 2-2V7M7 10h6" /></>}
  </svg>;
}
export default function ExplorerToolbar({ disabled, onNewFile, onNewFolder, onRefresh, onCollapse }: { disabled: boolean; onNewFile: () => void; onNewFolder: () => void; onRefresh: () => void; onCollapse: () => void }) {
  const actions: { icon: Action; label: string; onClick: () => void }[] = [
    { icon: "file", label: "New File", onClick: onNewFile },
    { icon: "folder", label: "New Folder", onClick: onNewFolder },
    { icon: "refresh", label: "Refresh Explorer", onClick: onRefresh },
    { icon: "collapse", label: "Collapse All", onClick: onCollapse },
  ];
  return <div className="explorer-toolbar" role="group" aria-label="Explorer actions">
    {actions.map(action => <button key={action.icon} type="button" title={action.label} aria-label={action.label} disabled={disabled} onClick={action.onClick}><ToolbarIcon action={action.icon} /></button>)}
  </div>;
}
