import { invoke } from "@tauri-apps/api/core";
import { parseDesign, type DesignDocument } from "./model";
export type StoredDesign = { document: DesignDocument; revision: string };
export async function listDesigns(workspace: string) {
  const result = await invoke<{ documents: { document: unknown; revision: string }[]; errors: string[] }>("designs_list", { workspace });
  const documents: StoredDesign[] = [];
  for (const item of result.documents) {
    try { documents.push({ document: parseDesign(item.document), revision: item.revision }); }
    catch (cause) { result.errors.push(`Could not open design: ${cause}`); }
  }
  return { documents, errors: result.errors };
}
export const saveDesign = (workspace: string, document: DesignDocument, revision: string | null) => invoke<string>("designs_save", { workspace, document: parseDesign(document), revision });
export const deleteDesign = (workspace: string, id: string, revision: string) => invoke<void>("designs_delete", { workspace, id, revision });
