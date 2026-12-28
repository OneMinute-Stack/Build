import { invoke } from "@tauri-apps/api/core";
import { evictSetting, flushStorage, initializeStorage } from "../appStorage";

export type StorageRecord = { name: string; project: string; stamp: string; updated: number; category: string; bytes: number };
export type StoragePage = {
  count: number; bytes: number; warning?: string;
  groups: { name: string; count: number; bytes: number }[];
  rows: StorageRecord[];
};
export type Preview = { text?: string; truncated?: boolean; image?: string };
export type StorageQuery = { search: string; category: string; page: number; sort: string };
export const storagePageSize = 25;
export const recordKey = (record: StorageRecord) => JSON.stringify([record.project, record.name]);

export function sizeLabel(bytes: number) {
  const unit = Math.min(3, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return (bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " " + ["B", "KB", "MB", "GB"][unit];
}
export async function listStorage(query: StorageQuery) {
  await flushStorage();
  return invoke<StoragePage>("storage_list", query);
}
export async function previewRecord(row: StorageRecord) {
  const preview = await invoke<Preview>("storage_preview", { row });
  if (preview.text && !preview.truncated) {
    try { preview.text = JSON.stringify(JSON.parse(preview.text), null, 2); } catch { /* Plain text. */ }
  }
  return preview;
}
export async function deleteRecords(rows: StorageRecord[]) {
  await flushStorage();
  await invoke("storage_delete", { rows });
  for (const row of rows) if (!row.project) evictSetting(row.name);
}
export const maintainStorage = (action: "optimize" | "reveal") => invoke<void>("storage_maintenance", { action });

export async function transferStorage(restore: boolean) {
  await flushStorage();
  const count = await invoke<number | null>("storage_transfer", { restore });
  if (count !== null && restore) {
    await initializeStorage();
    window.dispatchEvent(new StorageEvent("storage"));
  }
  return count;
}
