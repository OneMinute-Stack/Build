import type { Project } from "../../hooks/useProjectActions";
import HomeIcon from "./HomeIcon";

type Props = {
  projects: Project[];
  busy: boolean;
  onOpen: (path: string) => void;
};

export default function RecentProjects({ projects, busy, onOpen }: Props) {
  return (
    <section className="recent-projects" aria-labelledby="recent-projects-title">
      <h2 className="recent-projects-row" id="recent-projects-title">
        <HomeIcon icon="history" />
        <span>Recent projects</span>
      </h2>
      {projects.length === 0 ? (
        <p className="recent-projects-empty">No recent projects yet. Open, create, or clone a project to get started.</p>
      ) : (
        <ul className="recent-projects-list">
          {projects.map(project => (
            <li key={project.path}>
              <button className="recent-project" type="button" title={project.path} disabled={busy} onClick={() => onOpen(project.path)}>
                <HomeIcon icon="folder" />
                <strong>{project.name}</strong>
                <span className="recent-project-path">{project.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
