import { appStorage } from "./appStorage.ts";
import { invoke } from "@tauri-apps/api/core";
import type { editor } from "monaco-editor/editor/editor.api.js";
export type EditorRecovery = { version: 1; active: string | null; files: { path: string; draft?: string; revision?: string; view?: editor.ICodeEditorViewState | null }[] };
export const readEditorRecovery = (workspace: string) => invoke<EditorRecovery | null>("ide_session", { workspace });
export const saveEditorRecovery = (workspace: string, snapshot: EditorRecovery) => invoke<void>("ide_session", { workspace, snapshot });
export function readLocalState<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; } }
export function saveLocalState(key: string, value: unknown) { try { appStorage.setItem(key, JSON.stringify(value)); } catch { /* Native editor recovery remains available if UI preferences cannot be stored. */ } }
