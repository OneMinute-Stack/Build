import { type Project, useProjectActions } from "../hooks/useProjectActions";
import { useHomeShortcuts } from "../hooks/useHomeShortcuts";
import ProjectDialog from "../components/home/ProjectDialog";
import ProjectActionCard from "../components/home/ProjectActionCard";
import RecentProjects from "../components/home/RecentProjects";
import "./HomePage.css";

export default function HomePage({ onProject, launchError = "" }: { onProject: (project: Project) => void; launchError?: string }) {
  const { modal, recentProjects, openRecentProject, notice, error, busy, cloneProgress, openProject, createProject, cloneRepository, closeModal, submit } = useProjectActions(onProject);
  useHomeShortcuts({ open: openProject, create: createProject, clone: cloneRepository, enabled: !busy && !modal });
  const actions = [
    { title: "Open a project", description: "Open a local workspace", icon: "folder", shortcut: "O", onClick: openProject },
    { title: "Create a project", description: "Start with a new idea", icon: "plus", shortcut: "N", onClick: createProject },
    { title: "Clone a repository", description: "Import a Git repository", icon: "branch", shortcut: "G", onClick: cloneRepository },
  ] as const;

  return (
    <main className="home-page" aria-label="Home">
      <section className="home-content" aria-label="Project actions">
        <div className="project-actions">
          {actions.map(({ title, description, icon, shortcut, onClick }) => (
            <ProjectActionCard
              key={icon}
              title={title}
              description={description}
              icon={icon}
              shortcut={shortcut}
              disabled={busy}
              onClick={onClick}
            />
          ))}
        </div>
        <RecentProjects projects={recentProjects} busy={busy} onOpen={openRecentProject} />
        <p className="home-notice" role="status">{notice || launchError}</p>
      </section>
      {modal && <ProjectDialog mode={modal} busy={busy} cloneProgress={cloneProgress} error={error} onClose={closeModal} onSubmit={submit} />}
    </main>
  );
}
