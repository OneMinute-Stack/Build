import { isImageFile } from "../workspace";

export type AgentFileTarget = { path: string; position?: { lineNumber: number; column: number } };

/** Only the scoped workspace reader may supply pixels for a chat file reference. */
export function agentImagePath(workspace: string, reference: string) {
  if (!workspace) return null;
  const target = agentFileTarget(workspace, reference);
  return target && isImageFile(target.path) ? target.path : null;
}

/** Resolve native file references to the editor's workspace-relative paths. */
export function agentFileTarget(workspace: string, reference: string): AgentFileTarget | null {
  let path = reference.trim();
  if (!path || path.startsWith("#") || path.includes("\0")) return null;
  if (/^file:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      path = (url.hostname && url.hostname !== "localhost" ? `//${url.hostname}` : "") + url.pathname + url.hash;
      if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
    } catch { return null; }
  } else if (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return null;
  const location = /(?:#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?::(\d+))?)$/.exec(path);
  const position = location ? { lineNumber: Math.max(1, Number(location[1] ?? location[3])), column: Math.max(1, Number(location[2] ?? location[4] ?? 1)) } : undefined;
  if (location) path = path.slice(0, location.index);
  try { path = decodeURIComponent(path); } catch { /* Native paths may contain literal percent signs. */ }
  path = path.replace(/\\/g, "/");
  const root = workspace.replace(/\\/g, "/").replace(/\/+$/, "");
  if (path.startsWith("/") || /^[a-z]:\//i.test(path)) {
    const insensitive = /^[a-z]:\//i.test(root) || root.startsWith("//");
    if (!(insensitive ? path.toLowerCase() : path).startsWith(`${insensitive ? root.toLowerCase() : root}/`)) return null;
    path = path.slice(root.length + 1);
  }
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") { if (!parts.length) return null; parts.pop(); }
    else if (part && part !== ".") parts.push(part);
  }
  return parts.length ? { path: parts.join("/"), ...(position ? { position } : {}) } : null;
}
