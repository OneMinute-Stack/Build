import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useRecentProjects } from "./useRecentProjects";
import { cloneRepository, type CloneProgress } from "../services/projectClone";

export type Project = { name: string; path: string };
export type ProjectDialogMode = "create" | "clone";

export function useProjectActions(onProject: (project: Project) => void) {
  const { recentProjects, rememberProject, forgetProject } = useRecentProjects();
  const [modal, setModal] = useState<ProjectDialogMode | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cloneProgress, setCloneProgress] = useState<CloneProgress | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function run(command: string, args?: Record<string, string>) {
    if (inFlight.current) return;
    if (!isTauri()) {
      const message = "Open the OneMinute Build desktop app to work with local project folders.";
      if (modal) setError(message); else setNotice(message);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    setCloneProgress(command === "clone_repository" ? { stage: "choosing", percent: null } : null);
    try {
      const result = command === "clone_repository"
        ? await cloneRepository(args?.repository ?? "", setCloneProgress)
        : await invoke<Project | null>(command, args);
      if (result) {
        setModal(null);
        const saved = rememberProject(result);
        setNotice(saved
          ? command === "clone_repository" ? "Repository cloned and selected." : command === "create_project" ? "Project folder created and selected." : "Project folder selected."
          : "Project selected, but recent history could not be saved on this device.");
        onProject(result);
      }
    } catch (cause) {
      const message = String(cause);
      if (command === "open_recent_project" && args?.path &&
          (message === "The project folder is unavailable." || message === "Select a project folder.")) {
        forgetProject(args.path);
        setNotice("Removed unavailable project from Recent projects.");
      } else if (modal) setError(message); else setNotice(message);
    } finally {
      inFlight.current = false;
      setBusy(false);
      setCloneProgress(null);
    }
  }

  function showModal(mode: ProjectDialogMode) {
    if (inFlight.current || modal) return;
    setError("");
    setNotice("");
    setModal(mode);
  }

  return {
    modal, recentProjects, notice, setNotice, error, busy, cloneProgress,
    openRecentProject: (path: string) => run("open_recent_project", { path }),
    openProject: () => run("open_project"),
    createProject: () => showModal("create"),
    cloneRepository: () => showModal("clone"),
    closeModal: () => { if (!inFlight.current) setModal(null); },
    submit: (value: string) => modal === "clone"
      ? run("clone_repository", { repository: value.trim() })
      : run("create_project", { name: value.trim() }),
  };
}
