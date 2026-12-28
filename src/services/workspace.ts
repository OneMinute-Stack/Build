import { invoke } from "@tauri-apps/api/core";
import mediaTypes from "./workspaceMedia.json";
export type FileEntry = { name: string; path: string; directory: boolean };
export type FileDocument = { content: string; revision: string };
// File and read-only diff tabs share the existing tab strip.
export type FileTab = { kind: "file" | "image" | "video" | "diff" | "research" | "design" | "brand-kit" | "design-components" | "devices"; id: string; title: string; dirty: boolean; saving: boolean };
export const listDirectory = (workspace: string, path: string) => invoke<FileEntry[]>("workspace_list", { workspace, path });
export const readFile = (workspace: string, path: string) => invoke<FileDocument>("workspace_read", { workspace, path });
export const saveFile = (workspace: string, path: string, content: string, revision: string) => invoke<string>("workspace_save", { workspace, path, content, revision });

export const createEntry = (workspace: string, parent: string, name: string, directory: boolean) => invoke<FileEntry>("workspace_create", { workspace, parent, name, directory });
export type EntryMutation = (entries: FileEntry[], operation: (entry: FileEntry) => Promise<FileEntry | null>, copying?: boolean) => Promise<FileEntry | null | undefined>;
export const renameEntry = (workspace: string, path: string, name: string) => invoke<FileEntry>("workspace_rename", { workspace, path, name });
export const pasteEntry = (workspace: string, source: string, parent: string, cut: boolean) => invoke<FileEntry>("workspace_paste", { workspace, source, parent, cut });
export const trashEntry = (workspace: string, path: string) => invoke<void>("workspace_trash", { workspace, path });
export const revealEntry = (workspace: string, path: string) => invoke<void>("workspace_reveal", { workspace, path });
export const copyEntryPaths = (workspace: string, paths: string[], relativePath: boolean) => invoke<void>("workspace_copy_path", { workspace, paths, relativePath });

export function mediaKind(path: string): "image" | "video" | undefined {
  const extension = /[^/\\]\.([^./\\]+)$/.exec(path)?.[1].toLowerCase();
  if (!extension || !Object.prototype.hasOwnProperty.call(mediaTypes, extension)) return;
  return mediaTypes[extension as keyof typeof mediaTypes].startsWith("image/") ? "image" : "video";
}
export const openWorkspaceMedia = (workspace: string, path: string) => invoke<string>("workspace_open_media", { workspace, path });
export const closeWorkspaceMedia = (url: string) => invoke<void>("workspace_close_media", { url });
export const isImageFile = (path: string) => mediaKind(path) === "image";
export const readWorkspaceImage = (workspace: string, path: string) => invoke<string>("workspace_image", { workspace, path });
