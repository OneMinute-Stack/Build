import { useEffect, useRef, useState } from "react";
import { storageError } from "../services/appStorage";
import { deleteRecords, listStorage, maintainStorage, previewRecord, recordKey, transferStorage, type Preview, type StoragePage, type StorageQuery, type StorageRecord } from "../services/settings/storage";

export function useStorageManager() {
  const [query, setQuery] = useState<StorageQuery>({ search: "", category: "", page: 0, sort: "date" });
  const [data, setData] = useState<StoragePage>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<StorageRecord[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState<{ key: string; content?: Preview }>();
  const request = useRef(0);
  function change(patch: Partial<StorageQuery>) {
    request.current++;
    setError(""); setLoading(true); setPreview(undefined); setSelected([]); setConfirming(false);
    setQuery(current => ({ ...current, page: 0, ...patch }));
  }
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void listStorage(query).then(page => { if (active) setData(page); })
        .catch(cause => { if (active) setError(String(cause)); })
        .finally(() => { if (active) setLoading(false); });
    }, query.search ? 180 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);
  useEffect(() => {
    const report = () => setError(storageError);
    window.addEventListener("build-storage-error", report);
    return () => window.removeEventListener("build-storage-error", report);
  }, []);
  async function inspect(row: StorageRecord) {
    const id = ++request.current;
    const key = recordKey(row);
    if (preview?.key === key) { setPreview(undefined); return; }
    setPreview({ key });
    try {
      const content = await previewRecord(row);
      if (id === request.current) setPreview({ key, content });
    } catch (cause) {
      if (id === request.current) { setError(String(cause)); setPreview(undefined); }
    }
  }
  async function act(action: "delete" | "optimize" | "reveal" | "export" | "restore") {
    if (busy || (action === "delete" && (!confirming || !selected.length))) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (action === "delete") {
        await deleteRecords(selected);
        setMessage("Selected local records deleted.");
      } else if (action === "restore" || action === "export") {
        const count = await transferStorage(action === "restore");
        if (count === null) return;
        setMessage(action === "restore" ? `Restored ${count} missing records. Reopen the workspace to refresh all views.` : "Database backup saved.");
      } else {
        await maintainStorage(action);
        if (action === "optimize") setMessage("Database optimized.");
      }
      if (action !== "reveal") change({ category: "" });
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); setConfirming(false); }
  }
  return { query, change, data, busy, loading, error, message, selected, setSelected, confirming, setConfirming, inspect, preview, act };
}
