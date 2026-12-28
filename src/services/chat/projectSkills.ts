import { listDirectory, readFile, type FileEntry } from "../workspace.ts";
import { invoke } from "@tauri-apps/api/core";
import type { Attachment } from "./native";

const directory = ".oneminute/skills";
export const syncProjectSkills = (workspace: string) => invoke<number>("project_skills_sync", { workspace });

export function skillEntries(entries: FileEntry[]) {
  return entries.filter(file => !file.directory && !file.name.startsWith(".") && /\.md$/i.test(file.name)
    && file.path === directory + "/" + file.name && !/[\\/]/.test(file.name))
    .map(file => ({ id: file.path, name: file.name.slice(0, -3) }));
}

export async function listSkills(workspace: string) {
  const root = await listDirectory(workspace, "");
  if (!root.some(entry => entry.directory && entry.name === ".oneminute")) return [];
  const metadata = await listDirectory(workspace, ".oneminute");
  if (!metadata.some(entry => entry.directory && entry.name === "skills")) return [];
  return skillEntries(await listDirectory(workspace, directory));
}

export async function loadSelectedSkills(workspace: string, files: Attachment[], read = readFile) {
  const limit = Math.floor(96000 / files.filter(file => file.reference).length);
  const result = [];
  for (const file of files) {
    if (file.reference?.category !== "Skills") { result.push(file); continue; }
    const path = file.reference.id;
    if (!/^\.oneminute\/skills\/[^.\\/][^\\/]*\.md$/i.test(path)) throw new Error("Invalid project skill path.");
    const { content } = await read(workspace, path);
    if (!content.trim()) throw new Error(file.name + " is empty.");
    if (content.length > limit) throw new Error(file.name + " is too large to include in this message.");
    result.push({ ...file, context: JSON.stringify({ path, markdown: content }) });
  }
  return result;
}
