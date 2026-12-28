import { agentFileTarget } from "./chat/fileLinks";

export const isMarkdownFile = (path: string | null) => !!path && /\.md$/i.test(path);

/** Markdown references are relative to the document, not the workspace root. */
export function markdownFileTarget(workspace: string, documentPath: string, reference: string) {
  if (!reference || reference.startsWith("#") || reference.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(reference)) return null;
  const pathname = reference.split(/[?#]/, 1)[0];
  if (!pathname) return null;
  const parent = documentPath.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
  return agentFileTarget(workspace, pathname.startsWith("/") ? pathname.slice(1) : `${parent ? `${parent}/` : ""}${pathname}`);
}
