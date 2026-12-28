import { Channel, invoke } from "@tauri-apps/api/core";
import type { Project } from "../hooks/useProjectActions";

export type CloneProgress = {
  stage: "choosing" | "connecting" | "counting" | "compressing" | "receiving" | "resolving" | "checkout" | "opening";
  percent: number | null;
};

export const cloneStageLabels: Record<CloneProgress["stage"], string> = {
  choosing: "Choose a destination in the folder picker…",
  connecting: "Connecting to the repository…",
  counting: "Counting objects",
  compressing: "Compressing objects",
  receiving: "Downloading objects",
  resolving: "Resolving changes",
  checkout: "Checking out files",
  opening: "Opening project…",
};

export function cloneRepository(repository: string, onProgress: (progress: CloneProgress) => void) {
  const progress = new Channel<CloneProgress>();
  progress.onmessage = onProgress;
  return invoke<Project | null>("clone_repository", { repository, progress });
}
