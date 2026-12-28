import { invoke } from "@tauri-apps/api/core";
export type GitRepository = { path: string; name: string };
export type GitChange = { path: string; originalPath: string | null; index: string; worktree: string; conflict: boolean };
export type GitStatus = { branch: string; detached: boolean; unborn: boolean; upstream: string | null; ahead: number; behind: number; branches: string[]; changes: GitChange[] };
export type GitDiff = { original: string; modified: string; originalLabel: string; modifiedLabel: string; message: string | null };
export type GitAction = "init" | "stage" | "unstage" | "commit" | "push" | "pull" | "switch";
export type GitRequest = { action: GitAction; paths?: string[]; message?: string; branch?: string };
export const gitRepositories = (workspace: string) => invoke<GitRepository[]>("git_repositories", { workspace });
export const gitStatus = (workspace: string, repository: string) => invoke<GitStatus>("git_status", { workspace, repository });
export const gitAction = (workspace: string, repository: string | null, request: GitRequest) => invoke<void>("git_action", { workspace, repository, paths: [], message: null, branch: null, ...request });
export const gitDiff = (workspace: string, repository: string, path: string, staged: boolean) => invoke<GitDiff>("git_diff", { workspace, repository, path, staged });
export const isStaged = (file: GitChange) => !file.conflict && file.index !== " " && file.index !== "?";
export const isUnstaged = (file: GitChange) => file.conflict || file.worktree !== " ";
export function workspaceGitPath(workspace: string, repository: string, path: string) {
  const root = workspace.replace(/\\/g, "/").replace(/\/$/, "");
  const absolute = `${repository.replace(/\\/g, "/").replace(/\/$/, "")}/${path}`;
  return absolute.startsWith(`${root}/`) ? absolute.slice(root.length + 1) : null;
}
