import type { JSONContent } from "@tiptap/react";
import type { ExcalidrawInitialDataState, BinaryFiles } from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";
import type { DesignPlan } from './designAI/direction';
// Retain the existing on-disk schema independently of the retired canvas engine.
type ResearchNode = { id: string; type?: "text" | "note" | "image"; position: { x: number; y: number }; data: { text?: string; image?: string } };
type Edge = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };
type Viewport = { x: number; y: number; zoom: number };
export type ResearchMode = "document" | "both" | "canvas";
export type ResearchCanvasData = { engine: "excalidraw"; version: 1; elements: NonNullable<ExcalidrawInitialDataState["elements"]>; appState: { scrollX: number; scrollY: number; zoom: { value: number } }; files: BinaryFiles };
export type ResearchBoard = { version: 1; id: string; name: string; kind?: "canvas" | "references" | "template"; nodes: ResearchNode[]; edges: Edge[]; viewport: Viewport; document?: JSONContent; canvas?: ResearchCanvasData; view?: { mode: ResearchMode; split: number }; designPlan?: DesignPlan };
// Quick Notes and the reference library are stored alongside ordinary boards.
export function visibleResearchBoards(boards: ResearchBoard[]) {
  const notes = boards.find(board => board.id === "quick-notes")
    ?? boards.find(board => board.name.toLowerCase() === "quick notes");
  return boards.filter(board => board.id !== notes?.id && board.kind !== "template" && board.kind !== "references");
}

// UI-only hydration: disk JSON and the default native list response contain relative asset paths.
export const listBoards = (workspace: string) => invoke<ResearchBoard[]>("research_list", { workspace, hydrateImages: true });
export const listTemplates = (workspace: string) => invoke<ResearchBoard[]>("research_list", { workspace, hydrateImages: true, templatesOnly: true });
// Keep legacy and unknown fields intact when adding document/canvas content.
export const saveBoard = (workspace: string, board: ResearchBoard) => invoke<void>("research_save", { workspace, board });
export const deleteBoard = (workspace: string, id: string) => invoke<void>("research_delete", { workspace, id });

export const readResearchSession = (workspace: string) => invoke<{ lastBoard: string | null; boardOrder?: string[] } | null>("research_session", { workspace });
export const saveResearchSession = (workspace: string, lastBoard: string | null, boardOrder?: string[]) => invoke("research_session", { workspace, selection: { lastBoard, ...(boardOrder ? { boardOrder } : {}) } });
