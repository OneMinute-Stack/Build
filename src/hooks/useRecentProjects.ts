import { appStorage } from "../services/appStorage.ts";
import { readPreferences } from "../services/settings/preferences";
import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Project } from "./useProjectActions";

const STORAGE_KEY = "oneminute-build.recent-projects";
const LIMIT = 7;

function readProjects(): Project[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    const projects: Project[] = [];
    for (const item of value) {
      if (item && typeof item.name === "string" && item.name.trim() &&
          typeof item.path === "string" && item.path.trim() &&
          !projects.some(project => project.path === item.path)) {
        projects.push({ name: item.name, path: item.path });
        if (projects.length === LIMIT) break;
      }
    }
    return projects;
  } catch {
    return [];
  }
}

export function useRecentProjects() {
  const [recentProjects, setRecentProjects] = useState(readProjects);

  useEffect(() => {
    const refresh = () => setRecentProjects(readProjects());
    const storage = (event: StorageEvent) => { if (event.key === STORAGE_KEY || event.key === null) refresh(); };
    window.addEventListener("storage", storage);
    window.addEventListener("recent-projects-changed", refresh);
    window.addEventListener("focus", refresh);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener("recent-projects-changed", refresh); window.removeEventListener("focus", refresh); };
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    void invoke<Project[]>("desktop_recent_projects", { history: { projects: recentProjects } }).then(available => {
      if (!live) return;
      const paths = new Set(available.map(project => project.path));
      const unavailable = new Set(recentProjects.filter(project => !paths.has(project.path)).map(project => project.path));
      if (unavailable.size) forgetProjects(unavailable);
    }).catch(console.error);
    return () => { live = false; };
  }, [recentProjects]);

  function forgetProjects(paths: Set<string>) {
    const next = readProjects().filter(project => !paths.has(project.path));
    setRecentProjects(next);
    try {
      appStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event("recent-projects-changed"));
    } catch { /* Still remove unavailable entries from this window. */ }
  }

  function rememberProject(project: Project): boolean {
    if (!readPreferences().rememberProjects) return true;
    const next = [
      { name: project.name, path: project.path },
      ...readProjects().filter(item => item.path !== project.path),
    ].slice(0, LIMIT);
    setRecentProjects(next);
    try {
      appStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event("recent-projects-changed"));
      return true;
    } catch {
      return false;
    }
  }

  return { recentProjects, rememberProject, forgetProject: (path: string) => forgetProjects(new Set([path])) };
}

export function clearRecentProjects() {
  appStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event("recent-projects-changed"));
}
