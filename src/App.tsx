import { lazy, Suspense, useEffect, useState } from "react";
import type { Project } from "./hooks/useProjectActions";
import { useRecentProjects } from "./hooks/useRecentProjects";
import { useResumeProject } from "./hooks/useResumeProject";
import { readLocalState, saveLocalState } from "./services/ideSession";
import { useAppRoute } from "./hooks/useAppRoute";
import { useCodexAuth } from "./hooks/useCodexAuth";
import { useClaudeAuth } from "./hooks/useClaudeAuth";
import OnboardingPage from "./pages/OnboardingPage";
import HomePage from "./pages/HomePage";
import ProviderUpdates from "./components/providers/ProviderUpdates";
import CrashReportsNotice from "./components/settings/CrashReportsNotice";
import ReleaseNotesDialog from "./components/settings/ReleaseNotesDialog";
import { hasInstalledUpdate, rememberInstalledVersion } from "./services/settings/updates";
import { useNativeShortcutContext } from "./hooks/useNativeShortcuts";
import { useNativeEditorHistory } from "./hooks/useNativeEditorHistory";
import { useInterfaceTypography } from "./hooks/useInterfaceTypography";
import { useInterfaceAccent } from "./hooks/useInterfaceAccent";
import { useIdeZoom } from "./hooks/useIdeZoom";
import { useTelemetry } from "./hooks/useTelemetry";
import { useCrashReports } from "./hooks/useReportSetting";
import { reportReady } from "./services/errorReports";
import "./App.css";

const onboardingKey = "oms.ide.onboarding-complete";
const WorkspacePage = lazy(() => import("./pages/WorkspacePage"));

export default function App() {
  useEffect(reportReady, []);
  useTelemetry();
  const reports = useCrashReports();
  useIdeZoom();
  useInterfaceTypography();
  useInterfaceAccent();
  useNativeEditorHistory();
  useNativeShortcutContext();
  const { rememberProject } = useRecentProjects();
  const [workspaceId, setWorkspaceId] = useState(0);
  function selectProject(project: Project) {
    rememberProject(project);
    saveLocalState("oms.ide.last-project", project.path);
    setProject(project);
    setWorkspaceId((id) => id + 1);
  }
  const [project, setProject] = useState<Project | null>(null);
  useEffect(() => {
    if (project) saveLocalState("oms.ide.last-project", project.path);
  }, [project]);
  const auth = useCodexAuth();
  const claude = useClaudeAuth();
  const [onboarded, setOnboarded] = useState(() =>
    readLocalState(onboardingKey, false),
  );
  const [previewOnboarding, setPreviewOnboarding] = useState(
    () => import.meta.env.DEV && import.meta.env.ONBOARDING,
  );
  const [showNotes, setShowNotes] = useState(hasInstalledUpdate);
  useEffect(() => {
    if (!showNotes) rememberInstalledVersion();
  }, [showNotes]);
  const launch = useResumeProject(selectProject);
  const showTour =
    previewOnboarding || (!onboarded && !launch.home && !project);
  useAppRoute(
    previewOnboarding
      ? "/onboarding"
      : launch.restoring
        ? null
        : project
          ? "/workspace"
          : showTour
            ? "/onboarding"
            : "/home",
  );

  function finishOnboarding() {
    if (!previewOnboarding) saveLocalState(onboardingKey, true);
    setPreviewOnboarding(false);
    setOnboarded(true);
    reports.accept();
  }

  if (launch.restoring && !previewOnboarding)
    return (
      <main className="session-loading" role="status">
        Opening Build…
      </main>
    );
  if (showTour)
    return (
      <><OnboardingPage auth={auth} claude={claude} reports={reports} onFinish={finishOnboarding} /><ProviderUpdates /></>
    );
  // Let startup trust prompts and any denial message finish first.
  const notes = launch.error ? <ProviderUpdates />
    : showNotes ? <ReleaseNotesDialog onClose={() => setShowNotes(false)} />
    : reports.unseen ? <CrashReportsNotice reports={reports} />
    : <ProviderUpdates />;
  if (!project)
    return <><HomePage onProject={selectProject} launchError={launch.error} />{notes}</>;

  return (
    <Suspense
      fallback={
        <main className="session-loading" role="status">
          Opening workspace…
        </main>
      }
    >
      <WorkspacePage
        key={workspaceId}
        project={project}
        account={auth.account}
        auth={auth}
        onHome={() => {
          saveLocalState("oms.ide.last-project", null);
          setProject(null);
        }}
        onProject={selectProject}
      />
      {notes}
    </Suspense>
  );
}
