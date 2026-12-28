import { invoke } from "@tauri-apps/api/core";

export function formatDocument(workspace: string, path: string, content: string): Promise<string> {
  return invoke<string>("format_document", { workspace, path, content });
}

export async function canFormat(path: string) {
  const { plugins } = await import("../../src-tauri/formatting/manifest.json");
  const name = path.split("/").pop()!.toLowerCase();
  const extension = name.includes(".") ? name.split(".").pop()! : "";
  return plugins.some(p => p.extensions.includes(extension) || p.fileNames.some(n => n.toLowerCase() === name) || (p.id === "dockerfile" && name.startsWith("dockerfile.")));
}
