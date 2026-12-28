import { useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search, Trash2 } from "lucide-react";
import { useStorageManager } from "../../hooks/useStorageManager";
import { storageError } from "../../services/appStorage";
import { recordKey, sizeLabel, storagePageSize } from "../../services/settings/storage";
import { Group, Row } from "./Controls";
import "./StorageManager.css";

export default function StorageManager() {
  const [expanded, setExpanded] = useState(false);
  const { query, change, data, busy, loading, error, message, selected, setSelected, confirming, setConfirming, inspect, preview, act } = useStorageManager();
  const total = data?.groups.reduce((sum, group) => sum + group.bytes, 0) || 0;
  const blocked = busy || confirming;
  const page = query.page + 1;
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / storagePageSize));
  return <Group title="Storage manager">
    <Row title={data ? `Local database · ${sizeLabel(data.bytes)}` : "Local database"} description="Includes Build settings and compressed project backups. Original project files and native AI sessions are stored separately.">
      <button className="pref-action" disabled={blocked} aria-expanded={expanded} onClick={() => { setExpanded(!expanded); change({ search: "", category: "" }); }}>{expanded ? "Close" : "Manage storage"}</button>
    </Row>
    {data?.warning && <div className="pref-row" role="alert">Project backup delayed. {data.warning}</div>}
    {(error || storageError) && <div className="pref-row" role="alert">{error || storageError}</div>}
    {message && <div className="pref-row" role="status">{message}</div>}
    {expanded && <div className="pref-row pref-stack storage-manager">
      <div className="storage-distribution" aria-hidden="true">
        {data?.groups.map((g, i) => <span key={g.name} style={{ flexGrow: g.bytes / (total || 1), opacity: 1 - i * .08 }} />)}
      </div>
      <p>Choose a category to filter. Sizes include shared files in each category. The database stores identical content once.</p>
      <div className="storage-groups">
        {data?.groups.map(g => <button key={g.name} disabled={blocked} aria-pressed={query.category === g.name} onClick={() => change({ category: query.category === g.name ? "" : g.name })}>
          <span>{g.name} · {g.count}</span><strong>{sizeLabel(g.bytes)}</strong>
        </button>)}
      </div>
      <div className="pref-actions">
        <label className="pref-search"><Search /><input aria-label="Search records" placeholder="Search name or project" type="search" value={query.search} disabled={blocked} onChange={e => change({ search: e.target.value })} /></label>
        <div className="pref-select"><select aria-label="Sort records" value={query.sort} disabled={blocked} onChange={e => change({ sort: e.target.value })}>
          <option value="date">Recently saved</option><option value="size">Largest first</option><option value="name">Name</option>
        </select></div>
        <button className="pref-icon" aria-label="Refresh storage" disabled={blocked} onClick={() => change({ page: query.page })}><RefreshCw className={loading ? "pref-spin" : ""} /></button>
      </div>
      {loading ? <p role="status">Reading storage…</p> : data && <>
        {data.rows.length > 0 && <div className="pref-actions">
          <label><input type="checkbox" checked={selected.length === data.rows.length} disabled={blocked} onChange={e => setSelected(e.target.checked ? data.rows : [])} /> Select page</label>
          <button className="pref-action" disabled={blocked || !selected.length} onClick={() => setConfirming(true)}><Trash2 /> Delete{selected.length ? " (" + selected.length + ")" : ""}</button>
        </div>}
        {confirming && <div role="alertdialog" aria-label="Confirm deletion" className="storage-confirm">
          <strong>Delete {selected.length} selected {selected.length === 1 ? "record" : "records"} permanently?</strong>
          {selected.some(r => !!r.project) && <p>This removes local recovery copies only. Files in .oneminute stay in place. Each deleted copy becomes available again after its source changes.</p>}
          {selected.some(r => !r.project) && <p>Selected settings or saved activity will be removed. Deleting chat links can separate mixed conversations. Native messages stay on disk. Reopen the workspace to refresh all views.</p>}
          <div className="pref-actions">
            <button className="pref-action" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
            <button className="pref-action pref-danger" disabled={busy} onClick={() => void act("delete")}>Delete permanently</button>
          </div>
        </div>}
        <div>
          {data.rows.length === 0 && <p>No matching records.</p>}
          {data.rows.map(row => {
            const key = recordKey(row), open = preview?.key === key, content = open ? preview.content : undefined;
            return <div key={key} className="storage-item">
              <div><input type="checkbox" aria-label={`Select ${row.name}`} disabled={blocked} checked={selected.includes(row)} onChange={e => setSelected(e.target.checked ? [...selected, row] : selected.filter(r => r !== row))} />
                <button disabled={blocked} aria-expanded={open} onClick={() => void inspect(row)}>
                  <span>{row.name}<small>{row.project || row.category} · {new Date(row.updated * 1000).toLocaleDateString()}</small></span>
                  <span>{sizeLabel(row.bytes)}</span><ChevronRight />
                </button>
              </div>
              {open && (!content ? <p>Loading preview…</p> : content.image ? <img src={content.image} alt={row.name} /> : <pre tabIndex={0}>{content.text}{content.truncated && "\n… Preview limited to 64 KB"}</pre>)}
            </div>;
          })}
        </div>
        <div className="pref-actions">
          <button className="pref-action" aria-label="Previous page" disabled={blocked || page <= 1} onClick={() => change({ page: query.page - 1 })}><ChevronLeft /></button>
          <span>{data.count} records · Page {page} of {pages}</span>
          <button className="pref-action" aria-label="Next page" disabled={blocked || page >= pages} onClick={() => change({ page: query.page + 1 })}><ChevronRight /></button>
        </div>
      </>}
      <p>Exports contain private project data and settings, excluding saved approvals. Only restore a backup you trust. Restore adds missing records and keeps existing data.</p>
      <div className="pref-actions">
        <button className="pref-action" disabled={blocked} onClick={() => void act("export")}>Export backup</button>
        <button className="pref-action" disabled={blocked} onClick={() => void act("restore")}>Restore missing data</button>
        <button className="pref-action" disabled={blocked} onClick={() => void act("reveal")}>Show database file</button>
        <button className="pref-action" disabled={blocked} onClick={() => void act("optimize")}>Optimize database</button>
      </div>
    </div>}
  </Group>;
}
