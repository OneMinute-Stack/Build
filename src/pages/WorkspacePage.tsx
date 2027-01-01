import { useDeviceAgent } from "../hooks/useDeviceAgent";
import { useBrowserPreview } from "../hooks/useBrowserPreview";
import { useDesignCanvasTools } from "../hooks/useDesignCanvasTools";
import { useDesignTools } from "../hooks/useDesignTools";
import type { BrowserCitationRequest, BrowserTab } from "../services/browser";
import { useResearchTools } from "../hooks/useResearchTools";
import { codingChatStore } from "../services/chat/codingChats";
import type { CodingSession, StartCodingSession } from "../services/researchAI/codingSession";
import AgentChangesReview from "../components/workspace/AgentChangesReview";
import type { AgentReview } from "../services/chat/review";
import { CommandSearch, CommandPalette } from "../components/workspace/CommandPalette";
import WorkspaceChat from "../components/workspace/WorkspaceChat";
import { useRightSidebarResize } from "../hooks/useRightSidebarResize";
import WorkspacePanelControls from "../components/workspace/WorkspacePanelControls";
import ReportBugButton from "../components/workspace/ReportBugButton";
import UpdateButton from "../components/workspace/UpdateButton";
import type { DesignNode } from "../services/designs/model";
import ComponentsWorkspace from "../components/designs/ComponentsWorkspace";
import { Activity, lazy, Suspense, useEffect, useRef, useState } from "react";
import { useDesignDocuments } from "../hooks/useDesignDocuments";
import { useProjectSkills } from "../hooks/useProjectSkills";
import DesignPanel from "../components/designs/DesignPanel";
import BrandKitWorkspace from "../components/designs/BrandKitWorkspace";
import { useResearchBoards } from "../hooks/useResearchBoards";
import ResearchTemplates from "../components/research/ResearchTemplates";
import ResearchAssistant from "../components/research/ResearchAssistant";
import ResearchPanel from "../components/research/ResearchPanel";
import "../components/research/Research.css";
import { useSourceControl } from "../hooks/useSourceControl";
import { useGitDiffTabs } from "../hooks/useGitDiffTabs";
import SourceControlPanel from "../components/workspace/SourceControlPanel";
import GitDiffEditor from "../components/workspace/GitDiffEditor";
import type { CodexAccount, useCodexAuth } from "../hooks/useCodexAuth";
import SearchPanel from "../components/workspace/SearchPanel";
import TerminalPanel from "../components/workspace/TerminalPanel";
import { useTerminalSessions } from "../hooks/useTerminalSessions";
import { useAutoDismiss } from "../hooks/useAutoDismiss";
import { type Project, useProjectActions } from "../hooks/useProjectActions";
import { useCodingContext } from "../hooks/useCodingContext";
import { useWorkspaceEditor } from "../hooks/useWorkspaceEditor";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges";
import { useWorkspaceShortcuts } from "../hooks/useWorkspaceShortcuts";
import { useWorkspaceFileOperations } from "../hooks/useWorkspaceFileOperations";
import { useFileTabDrag } from "../hooks/useFileTabDrag";
import { readLocalState, saveLocalState } from "../services/ideSession";
import { useMarkdownView } from "../hooks/useMarkdownView";
import { isMarkdownFile } from "../services/markdownPreview";
import MarkdownViewSelect from "../components/workspace/MarkdownViewSelect";
import MediaPreview from "../components/workspace/MediaPreview";
import FileIcon from "../components/workspace/FileIcon";
import { useSidebarResize } from "../hooks/useSidebarResize";
import Explorer from "../components/workspace/Explorer";
import EditorChatButton from "../components/workspace/EditorChatButton";
import EmptyEditor from "../components/workspace/EmptyEditor";
import EditorBreadcrumbs from "../components/workspace/EditorBreadcrumbs";
import DesignAssistant from "../components/designs/DesignAssistant";
import EditorTabs from "../components/workspace/EditorTabs";
import UnsavedDialog from "../components/workspace/UnsavedDialog";
import ActivityBar from "../components/workspace/ActivityBar";
import { workspaceTools, type WorkspaceTool } from "../services/workspaceTools";
import { useActivityOrder } from "../hooks/useActivityBarOrder";
import { useWorkspaceAppearance } from "../hooks/useWorkspaceAppearance";
import { useBuildUpdates } from "../hooks/useBuildUpdates";
import "./WorkspacePage.css";
const ProfilePage = lazy(() => import("./ProfilePage"));
const SettingsPage = lazy(() => import("./SettingsPage"));
const brandKitTabId = "brand-kit:workspace";
const DesignWorkspace = lazy(() => import("../components/designs/DesignWorkspace"));
const MarkdownPreview = lazy(() => import("../components/workspace/MarkdownPreview"));
const ResearchWorkspace = lazy(() => import("../components/research/ResearchWorkspace"));
const DevicesWorkspace = lazy(() => import("../components/devices/DevicesWorkspace"));
const devicesTab = { id: "devices:preview", kind: "devices", title: "Devices", dirty: false, saving: false } as const;
const BrowserWorkspace = lazy(() => import("../components/browser/BrowserWorkspace"));
export default function WorkspacePage({ project, account, auth, onProject }: { auth: ReturnType<typeof useCodexAuth>; project: Project; account: CodexAccount; onHome: () => void; onProject: (project: Project) => void }) {
  const [settingsView, setSettingsView] = useState<"expanded" | "collapsed" | null>(null);
  const [panel, setPanel] = useState<"settings" | "profile" | null>(null);
  const [profileSidebar, setProfileSidebar] = useState(true);
  const settingsOpen = panel === "settings";
  const profileOpen = panel === "profile";
  const [historyRequest, setHistoryRequest] = useState(0);
  const [codingChats] = useState(codingChatStore);
  const sessionStarter = useRef<StartCodingSession>(null);
  const [sessionRequest, setSessionRequest] = useState<CodingSession>();
  const { light, density } = useWorkspaceAppearance();
  const [agentReview, setAgentReview] = useState<{ review: AgentReview; provider: string; returnFocus: HTMLElement | null } | null>(null);
  useEffect(() => { setAgentReview(null); }, [project.path]);
  const sessionKey = `oms.ide.layout:${project.path}`;
  const [savedLayout] = useState(() => readLocalState<{ tool?: WorkspaceTool; sidebar?: boolean; explorerSidebar?: boolean; designSidebar?: boolean; designLayers?: boolean; rightSidebar?: boolean; rightSidebarWidth?: number | null; rightSidebarRestoreWidth?: number; researchIds?: string[]; activeResearch?: string | null; diffs?: { repository: string; path: string; staged: boolean }[]; activeDiff?: string | null }>(sessionKey, {}));
  const layoutRestored = useRef(false);
  const editor = useWorkspaceEditor(project.path, light);
  const markdown = useMarkdownView();
  const diffs = useGitDiffTabs();
  const [selectedTool, setActiveTool] = useState<WorkspaceTool>(savedLayout.tool && savedLayout.tool !== "settings" && savedLayout.tool !== "profile" && savedLayout.tool in workspaceTools ? savedLayout.tool : "explorer");
  // Automatic previews are temporary. Keep the editor and saved layout intact.
  const [previewing, setPreviewing] = useState<"browser" | "devices" | null>(null);
  const activeTool = previewing ?? selectedTool;
  const devicesVisible = activeTool === "devices";
  const [devicesOpened, setDevicesOpened] = useState(devicesVisible);
  const [devicesSidebar, setDevicesSidebar] = useState<HTMLDivElement | null>(null);
  const [researchOpened, setResearchOpened] = useState(activeTool === "research");
  const research = useResearchBoards(project.path, activeTool === "research", savedLayout);
  const [designAIButtonContainer, setDesignAIButtonContainer] = useState<HTMLDivElement | null>(null);
  const [researchAIButtonContainer, setResearchAIButtonContainer] = useState<HTMLDivElement | null>(null);
  const [designAIOpen, setDesignAIOpen] = useState(false);
  const [researchAIOpen, setResearchAIOpen] = useState(false);
  const researchTools = useResearchTools(project.path, { getBoards: research.getBoards, active: research.getActive, create: research.create, update: research.update, flush: research.flush }, research.ready,
    (prompt, provider, signal) => sessionStarter.current!(prompt, provider, signal));
  const designs = useDesignDocuments(project.path, activeTool === "designs");
  const canvasTools = useDesignCanvasTools(project.path, designs);
  const designTools = useDesignTools({ getBoards: research.getBoards, active: research.getActive, create: name => research.create(name, false), update: research.update, flush: research.flush }, research.ready, researchTools, canvasTools.tool);
  const [brandKitOpened, setBrandKitOpened] = useState(false);
  const [designLibrary, setDesignLibrary] = useState<"brand" | "components" | null>(null);
  const brandKitActive = designLibrary === "brand";
  const [componentInsertion, setComponentInsertion] = useState<{ designId: string; node: DesignNode } | null>(null);
  const [componentDestination, setComponentDestination] = useState<string | null>(null);
  const [componentsOpened, setComponentsOpened] = useState(false);
  const componentsVisible = designLibrary === "components" && activeTool === "designs" && !designs.active;
  function setBrandKitActive(active: boolean) { setDesignLibrary(active ? "brand" : null); }
  function openComponents() { if (designs.active) setComponentDestination(designs.active); designs.select(null); activateTool("designs"); setComponentsOpened(true); setDesignLibrary("components"); setSidebar(true); }
  const brandKitVisible = brandKitActive && activeTool === "designs" && !designs.active;
  const utilityTabVisible = brandKitVisible || componentsVisible || devicesVisible;
  const markdownActive = isMarkdownFile(editor.active) && !diffs.active && !research.active && !designs.active && !utilityTabVisible;
  const markdownPreview = markdownActive && markdown.view === "preview";
  function openBrandKit() {
    designs.select(null);
    activateTool("designs");
    setBrandKitOpened(true);
    setBrandKitActive(true);
    setSidebar(true);
  }
  function activateTool(tool: WorkspaceTool) {
    setPreviewing(null);
    showWorkspaceContent();
    if (tool === "research") setResearchOpened(true);
    else research.select(null);
    if (tool !== selectedTool) {
      if (selectedTool === "explorer") explorerSidebar.current = sidebar;
      if (tool === "explorer") setSidebar(explorerSidebar.current);
      if (selectedTool === "designs") designSidebar.current = sidebar;
      if (tool === "designs") setSidebar(designSidebar.current);
      restoreChatToExplorer();
    }
    setActiveTool(tool);
  }
  const [treeRevision, setTreeRevision] = useState(0);
  useProjectSkills(project.path, () => setTreeRevision(value => value + 1));
  function revealFile() {
    if (devicesVisible) activateTool("explorer");
    showWorkspaceContent();
    if (chatVisible) setChatPage(null);
    setBrandKitActive(false);
    if (designs.active) designs.select(null);
    research.select(null);
    diffs.select(null);
  }
  const displayEditor = { ...editor,
    open: (...args: Parameters<typeof editor.open>) => { revealFile(); return editor.open(...args); },
    openInTab: (...args: Parameters<typeof editor.openInTab>) => { revealFile(); return editor.openInTab(...args); },
  };
  // Open editor tabs belong to the workspace, independently of the sidebar section.
  const visibleTabs = [
    ...editor.tabs,
    ...diffs.tabs,
    ...(componentsOpened ? [{ id: "design-components", kind: "design-components" as const, title: "Components", dirty: false, saving: false }] : []),
    ...(brandKitOpened ? [{ id: brandKitTabId, kind: "brand-kit" as const, title: "Brand Kit", dirty: false, saving: false }] : []),
    ...designs.documents.filter(document => designs.openIds.includes(document.id)).map(document => ({
      id: `design:${document.id}`, kind: "design" as const, title: document.name,
      dirty: designs.dirtyPaths().includes(`design:${document.id}`), saving: designs.busy,
    })),
    ...(devicesOpened ? [devicesTab] : []),
    ...research.boards.filter(board => researchOpened && research.openIds.includes(board.id)).map(board => ({
      id: `research:${board.id}`, kind: "research" as const, title: board.kind === "references" ? "Templates" : board.name,
      dirty: research.dirtyPaths().includes(`research:${board.id}`), saving: false,
    })),
  ];
  const activeTab = devicesVisible ? devicesTab.id : componentsVisible ? "design-components" : brandKitVisible ? brandKitTabId : designs.active ? `design:${designs.active}` : research.active ? `research:${research.active}` : diffs.active ?? editor.active;
  const terminals = useTerminalSessions(editor.setMessage);
  const actions = useProjectActions(onProject);
  const [designLayers, setDesignLayers] = useState(savedLayout.designLayers ?? true);
  const designSidebar = useRef(savedLayout.designSidebar ?? true);
  const [sidebar, setSidebar] = useState(savedLayout.sidebar ?? true);
  const explorerSidebar = useRef(savedLayout.explorerSidebar ?? true);
  // A chat opened elsewhere is only visible there until the next page change.
  const [chatPage, setChatPage] = useState<WorkspaceTool | null>(savedLayout.rightSidebar ? "explorer" : null);
  const rightSidebar = chatPage !== null;
  function restoreChatToExplorer() {
    setChatPage(page => page === null ? null : "explorer");
  }
  const { rightSidebarWidth, rightSidebarRestoreWidth } = savedLayout;
  const rightResize = useRightSidebarResize({
    temporarySplit: !!previewing,
    initialRestoreWidth: typeof rightSidebarRestoreWidth === "number" && rightSidebarRestoreWidth > 0 ? rightSidebarRestoreWidth : undefined,
    initialWidth: rightSidebarWidth === null || (typeof rightSidebarWidth === "number" && rightSidebarWidth > 0) ? rightSidebarWidth : 440,
  });
  const chatVisible = !panel && chatPage === selectedTool && !(previewing && rightResize.available <= rightResize.min);
  function keepResearchSidebar(id: string) {
    return id === research.templates?.id;
  }

  const [searchFocus, setSearchFocus] = useState(0);
  const [searchOpened, setSearchOpened] = useState(activeTool === "search");
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([]);
  const contextSources = {
    Research: research.visibleBoards, Designs: designs.documents, Browser: browserTabs,
    loadDesigns: designs.ready ? undefined : designs.loadForContext,
  };
  const [browserOpened, setBrowserOpened] = useState(activeTool === "browser");
  function showPreview(tool: "browser" | "devices", foreground: boolean) {
    if (tool === "browser") setBrowserOpened(true);
    else setDevicesOpened(true);
    if (!foreground || panel || agentReview || previewing || (!chatVisible && selectedTool !== "explorer")) return false;
    setPreviewing(tool);
    return true;
  }
  function finishPreview(tool: "browser" | "devices", taken: boolean) {
    if (previewing !== tool) return;
    // A manual tab selection takes precedence over the automatic return.
    if (taken) {
      setActiveTool(tool);
      if (chatVisible && rightResize.preferredWidth !== null && rightResize.preferredWidth < rightResize.available) setChatPage(tool);
    }
    setPreviewing(null);
  }
  const preview = useBrowserPreview(foreground => showPreview("browser", foreground), watching => finishPreview("browser", !watching));
  const deviceAgent = useDeviceAgent(project.path, foreground => showPreview("devices", foreground), taken => finishPreview("devices", taken));
  const [browserCitation, setBrowserCitation] = useState<BrowserCitationRequest>();
  const citationOrigins = useRef(new Map<string, { boardId: string; sidebar: boolean }>());
  function openResearchSource(source: { url: string; passage?: string }) {
    const id = crypto.randomUUID();
    if (research.active) citationOrigins.current.set(id, { boardId: research.active, sidebar });
    setBrowserCitation({ id, url: source.url, passage: source.passage });
    setBrowserOpened(true);
    activateTool("browser");
  }
  function closeResearchSource(id: string, returnToSource: boolean) {
    const origin = citationOrigins.current.get(id);
    citationOrigins.current.delete(id);
    if (!origin || !returnToSource) return;
    activateTool("research");
    research.open(origin.boardId);
    setSidebar(origin.sidebar);
  }
  const browserVisible = activeTool === "browser";
  const sidebarVisible = sidebar && !browserVisible && !panel;
  const workspaceResize = useSidebarResize();
  const designsResize = useSidebarResize("oms.ide.designs-sidebar-width", 200);
  const devicesResize = useSidebarResize("oms.ide.devices-sidebar-width", 208);
  const resize = devicesVisible ? devicesResize : activeTool === "designs" ? designsResize : workspaceResize;
  useEffect(() => {
    if (!editor.restored || !research.ready) return;
    if (!layoutRestored.current) {
      layoutRestored.current = true;
      for (const tab of savedLayout.diffs ?? []) diffs.open(tab.repository, tab.path, tab.staged);
      diffs.select(savedLayout.activeDiff ?? null);
      const board = research.getActive();
      setSidebar(selectedTool === "research" ? !board || keepResearchSidebar(board) : savedLayout.sidebar ?? true);
      return;
    }
    saveLocalState(sessionKey, { tool: selectedTool, sidebar, explorerSidebar: selectedTool === "explorer" ? sidebar : explorerSidebar.current, designSidebar: selectedTool === "designs" ? sidebar : designSidebar.current, designLayers, rightSidebar, rightSidebarWidth: rightResize.preferredWidth, rightSidebarRestoreWidth: rightResize.restoreWidth, researchIds: research.openIds, activeResearch: research.active, diffs: diffs.tabs, activeDiff: diffs.active });
  }, [editor.restored, research.ready, selectedTool, sidebar, designLayers, rightSidebar, rightResize.preferredWidth, rightResize.restoreWidth, research.openIds, research.active, diffs.tabs, diffs.active]);
  useEffect(() => {
    if (research.active) setSidebar(keepResearchSidebar(research.active));
  }, [research.active, research.templates?.id]);
  const saving = editor.tabs.some(tab => tab.saving) || designs.busy;
  const fileOperations = useWorkspaceFileOperations(editor, paths => changes.confirm(paths));
  const sourceControl = useSourceControl({
    workspace: project.path, enabled: activeTool === "sourceControl" && sidebarVisible,
    disabled: saving || fileOperations.busy || actions.busy,
    beforeAction: async request => {
      if (["stage", "pull", "switch"].includes(request.action) && editor.dirtyPaths().length) throw new Error("Save your open files before staging, pulling, or switching branches.");
      editor.setReadOnly(true);
      await editor.waitForReads();
    },
    onWorktreeChanged: async () => { await editor.reloadCleanDocuments(); setTreeRevision(value => value + 1); },
  });
  useEffect(() => { editor.setReadOnly(!!sourceControl.working || fileOperations.busy); }, [sourceControl.working, fileOperations.busy]);
  const changes = useUnsavedChanges(project.path, () => [...editor.dirtyPaths(), ...research.dirtyPaths(), ...designs.dirtyPaths()], path => path.startsWith("design:") ? designs.save(path.slice(7)) : path.startsWith("research:") ? research.flush() : editor.save(path), saving || fileOperations.busy || !!sourceControl.working);
  const updates = useBuildUpdates(changes.protectedChanges || actions.busy, actions.setNotice);
  const codingContext = useCodingContext(project.path, editor.editorRef, chatVisible, () => setChatPage(selectedTool));
  const fileDrag = useFileTabDrag(displayEditor.openInTab, fileOperations.busy || !!changes.pending || actions.busy || !!sourceControl.working, editor.reorderTab, chatVisible ? codingContext.addFile : undefined);
  useAutoDismiss(editor.message, editor.setMessage);
  useAutoDismiss(actions.notice, actions.setNotice);
  useAutoDismiss(changes.error, changes.setError);
  async function close(path: string) {
    if (path === devicesTab.id) {
      deviceAgent.takeOver();
      setDevicesOpened(false);
      if (devicesVisible) {
        const index = visibleTabs.findIndex(tab => tab.id === path);
        const neighbor = visibleTabs[index - 1] ?? visibleTabs[index + 1];
        if (neighbor) selectTab(neighbor.id);
        else activateTool("explorer");
      }
      return;
    }
    if (path === "design-components") { setComponentsOpened(false); if (componentsVisible) { setDesignLibrary(null); if (designs.openIds.length) designs.open(designs.openIds[designs.openIds.length - 1]); } return; } if (path === brandKitTabId) { setBrandKitOpened(false); if (brandKitVisible) setBrandKitActive(false); if (brandKitVisible && designs.openIds.length) designs.open(designs.openIds[designs.openIds.length - 1]); return; } if (path.startsWith("design:")) { const lastActiveDesign = designs.active === path.slice(7) && designs.openIds.length === 1; await designs.close(path.slice(7)); if (lastActiveDesign && componentsOpened) setDesignLibrary("components"); return; } if (path.startsWith("research:")) { await research.close(path.slice(9)); return; } if (sourceControl.working) return; if (diffs.tabs.some(tab => tab.id === path)) { diffs.close(path); return; } if (await changes.confirm(editor.dirtyPaths().filter(dirty => dirty === path))) editor.close(path); }
  async function openProject() { if (await research.flush() && await changes.confirm()) await actions.openProject(); }
  const activityOrder = useActivityOrder();
  function selectTool(tool: WorkspaceTool, shortcut = false) {
    if (tool === "profile") {
      setPanel(profileOpen ? null : "profile");
      return;
    }
    if (tool === "settings") {
      if (settingsOpen) setPanel(null);
      else openSettings();
      return;
    }
    if (tool === activeTool && chatVisible && rightResize.full) {
      if (tool !== "explorer") restoreChatToExplorer();
      else if (shortcut) setChatPage(null);
    }
    if (panel && tool === activeTool) {
      showWorkspaceContent();
      if (!browserVisible && tool !== "explorer" && tool !== "designs") setSidebar(true);
      return;
    }
    if (tool === "explorer") {
      if (tool === activeTool && !shortcut) setSidebar(value => !value);
      activateTool(tool);
      return;
    }
    const showSidebar = shortcut || tool !== activeTool || !sidebar;
    if (tool === "designs") {
      activateTool(tool);
      if (tool === activeTool && !shortcut) setSidebar(value => !value);
      if (!designLibrary && !designs.selectedId) {
        if (designs.openIds.length) designs.open(designs.openIds[designs.openIds.length - 1]);
        else if (componentsOpened) setDesignLibrary("components");
      }
      return;
    }
    if (tool === "devices") {
      setDevicesOpened(true);
      activateTool(tool);
      setSidebar(showSidebar);
      return;
    }
    if (tool === "browser") { setBrowserOpened(true); activateTool(tool); return; }
    if (tool === "research") {
      if (shortcut && tool === activeTool && research.current) return;
      if (tool === activeTool) research.restore();
      setSidebar(tool === activeTool ? showSidebar : !research.current);
      activateTool(tool);
      return;
    }
    if (tool === "search") setSearchOpened(true);
    setSidebar(showSidebar);
    activateTool(tool);
  }
  function showSearch() { setSearchOpened(true); activateTool("search"); setSidebar(true); setSearchFocus(value => value + 1); }
  function openSettings() {
    restoreChatToExplorer();
    setSettingsView(current => current ?? "expanded");
    setPanel("settings");
  }
  function showWorkspaceContent() {
    if (panel) setPanel(null);
  }
  function attachEditorContext() {
    if (!editor.active) return;
    if (activeTab === editor.active && !browserVisible && !markdownPreview && codingContext.addSelection()) return;
    codingContext.addFile(editor.active);
  }
  function toggleChat() {
    showWorkspaceContent();
    setChatPage(chatVisible ? null : selectedTool);
  }
  function openCodingSession(session: CodingSession) {
    activateTool("explorer");
    setChatPage("explorer");
    setSessionRequest({ ...session });
  }
  // Research and Design have their own AI. The Coding Agent belongs to the other tools.
  const researchAIReady = !!research.current && research.current.kind !== "references";
  const assistant = activeTool === "designs" ? { name: "Design AI", ready: !!designs.current, open: designAIOpen, setOpen: setDesignAIOpen }
    : activeTool === "research" ? { name: "Research AI", ready: researchAIReady, open: researchAIOpen, setOpen: setResearchAIOpen } : null;
  function toggleAI() {
    if (!assistant) { toggleChat(); return; }
    const shown = assistant.open && assistant.ready && editorVisible;
    showWorkspaceContent();
    // At full width, the Coding Agent would cover it.
    if (chatVisible && rightResize.full) restoreChatToExplorer();
    // Their AI works on a canvas or board. Without one, continue on the last that was open.
    if (!assistant.ready) {
      const pages = activeTool === "designs" ? designs : { ...research, documents: research.visibleBoards };
      const ids = pages.documents.map(page => page.id);
      const last = pages.openIds.filter(id => ids.includes(id)).slice(-1)[0] ?? ids[0];
      if (activeTool === "designs") setDesignLibrary(null);
      if (last) pages.open(last);
    }
    assistant.setOpen(!shown);
  }
  function toggleTerminal() {
    showWorkspaceContent();
    if (browserVisible && !chatVisible) activateTool("explorer");
    if (terminalVisible || !terminals.visible) terminals.toggle();
  }
  function toggleLeftSidebar() {
    if (profileOpen) { setProfileSidebar(value => !value); return; }
    if (settingsOpen) { setSettingsView(settingsView === "expanded" ? "collapsed" : "expanded"); return; }
    if (browserVisible) { activateTool("explorer"); setSidebar(true); }
    else if (designs.current && !utilityTabVisible) {
      const visible = !(sidebar || designLayers);
      setSidebar(visible); setDesignLayers(visible);
    } else setSidebar(value => !value);
  }
  const terminalVisible = terminals.visible && !panel && (!browserVisible || chatVisible);
  const editorVisible = !panel && !browserVisible && !(chatVisible && rightResize.full);
  const shortcutsDisabled = updates.phase === "installing" || !!agentReview || !!changes.pending || actions.busy || fileOperations.busy || !!sourceControl.working;
  function selectTab(id: string, viaShortcut = false) {
    if (id === devicesTab.id) {
      if (!devicesVisible) selectTool("devices");
      return;
    }
    if (id === "design-components") { openComponents(); return; }
    if (id === brandKitTabId) { openBrandKit(); return; }
    setBrandKitActive(false);
    if (id.startsWith("design:")) {
      activateTool("designs");
      designs.open(id.slice(7));
      return;
    }
    if (designs.active) designs.select(null);
    if (id.startsWith("research:")) {
      research.select(id.slice(9));
      activateTool("research");
      setSidebar(keepResearchSidebar(id.slice(9)));
      return;
    }
    research.select(null);
    if (chatVisible) setChatPage(null);
    // Keep board and design tabs in the strip while cycling through files.
    if (devicesVisible || (!viaShortcut && (activeTool === "research" || activeTool === "designs"))) activateTool("explorer");
    if (diffs.tabs.some(tab => tab.id === id)) diffs.select(id);
    else { diffs.select(null); editor.activate(id); }
  }
  function closeActiveTab() {
    if (panel) { setPanel(null); return; }
    if (!editorVisible) return;
    const tab = visibleTabs.find(item => item.id === activeTab);
    if (tab && !tab.saving) void close(tab.id);
  }
  const [commandsOpen, setCommandsOpen] = useState(false);
  const controls = {
    goToPage: (index: number) => selectTool(activityOrder[index], true),
    settings: openSettings, profile: () => setPanel("profile"), chat: toggleAI, codingAgent: toggleChat, search: showSearch,
    toggleTerminal, toggleSidebar: toggleLeftSidebar, open: openProject,
    save: () => { if (panel || utilityTabVisible) return; if (designs.active) void designs.save(designs.active); else if (research.active) void research.flush(); else if (!diffs.active) void editor.save(); }, close: closeActiveTab,
  };
  const commandPalette = () => setCommandsOpen(true);
  const reportScreen = agentReview ? "Agent changes review" : profileOpen ? "Profile" : settingsOpen ? "Settings"
    : chatVisible && rightResize.full ? "Coding Agent" : browserVisible ? "Browser"
    : devicesVisible ? "Devices" : componentsVisible ? "Components" : brandKitVisible ? "Brand Kit" : designs.current ? "Design canvas"
    : research.current ? "Research board" : diffs.current ? "Code diff" : editor.active ? "Code editor"
    : chatVisible ? "Coding Agent" : "Workspace";
  useWorkspaceShortcuts({ ...controls, commandPalette, editorActive: !!panel || !browserVisible, disabled: shortcutsDisabled });
  return <main className="workspace" inert={updates.phase === "installing"} aria-label="Workspace" data-theme={light ? "light" : "dark"} data-density={density}>
    <header className="workspace-titlebar" data-tauri-drag-region><CommandSearch project={project.name} disabled={shortcutsDisabled} onOpen={commandPalette} /><div className="workspace-header-actions"><UpdateButton updates={updates} /><ReportBugButton context={{ screen: reportScreen, section: workspaceTools[panel ?? activeTool].title, theme: light ? "light" : "dark" }} />{!agentReview && <WorkspacePanelControls left={profileOpen ? profileSidebar : settingsOpen ? settingsView === "expanded" : sidebarVisible || (!!designs.current && designLayers)} leftPanelId={profileOpen ? "profile-sidebar" : settingsOpen ? "settings-categories" : "workspace-sidebar"} terminal={terminalVisible} right={chatVisible} onLeft={toggleLeftSidebar} onTerminal={toggleTerminal} onRight={toggleChat} />}</div></header>
    {commandsOpen && <CommandPalette assistant={assistant?.name} controls={controls} order={activityOrder} canClose={!!panel || (editorVisible && visibleTabs.some(tab => tab.id === activeTab && !tab.saving))} canSave={!panel && !browserVisible && !utilityTabVisible && !!(designs.active || research.active || (editor.model && !diffs.active))} onClose={() => setCommandsOpen(false)} />}
    <div className="workspace-body" style={agentReview ? { display: "none" } : undefined}>
      <ActivityBar deviceRunning={!!deviceAgent.control} browserRunning={browserTabs.some(tab => !!tab.preview)} avatarUrl={account.avatarUrl} active={panel ?? activeTool} showTooltips={!sidebarVisible} onSelect={selectTool} />
      <aside id="workspace-sidebar" onPointerDown={fileDrag.onPointerDown} onPointerMove={fileDrag.onPointerMove} onPointerUp={fileDrag.onPointerUp} onPointerCancel={fileDrag.onPointerCancel} onLostPointerCapture={fileDrag.onPointerCancel} onClickCapture={fileDrag.onClickCapture} hidden={!sidebarVisible} className="workspace-sidebar" style={{ width: resize.width }}><div hidden={activeTool !== "explorer"}><Explorer refreshToken={treeRevision} workspace={project.path} name={project.name} active={editor.active} onOpen={displayEditor.open} disabled={fileOperations.busy || !!changes.pending || actions.busy || !!sourceControl.working} onMutation={fileOperations.run} onTerminal={terminals.open} /></div>{searchOpened && <SearchPanel workspace={project.path} editor={displayEditor} disabled={fileOperations.busy || !!changes.pending || actions.busy || !!sourceControl.working} visible={activeTool === "search" && sidebarVisible} focusRequest={searchFocus} />}{activeTool === "sourceControl" && <SourceControlPanel workspace={project.path} control={sourceControl} disabled={fileOperations.busy || !!changes.pending || actions.busy || saving} onDiff={(...args) => { revealFile(); diffs.open(...args); }} onOpen={displayEditor.open} />}{activeTool === "designs" && <DesignPanel designs={{ ...designs, open: id => { setBrandKitActive(false); designs.open(id); }, create: (name, target) => { const created = designs.create(name, target); if (created) setBrandKitActive(false); return created; } }} />}{activeTool === "research" && <ResearchPanel research={{ ...research, open: id => { research.open(id); setSidebar(keepResearchSidebar(id)); } }} />}{devicesOpened && <div ref={setDevicesSidebar} hidden={!devicesVisible} />}{!devicesVisible && activeTool !== "designs" && activeTool !== "research" && activeTool !== "explorer" && activeTool !== "search" && activeTool !== "sourceControl" && <div className="workspace-tool-placeholder"><h2>{workspaceTools[activeTool].title}</h2><p>{workspaceTools[activeTool].description}</p><p>Coming soon.</p></div>}</aside>{sidebarVisible && <div className="sidebar-resizer" role="separator" aria-label={devicesVisible ? "Devices sidebar width" : activeTool === "designs" ? "Design & Prototype sidebar width" : "Explorer width"} aria-orientation="vertical" aria-valuenow={resize.width} aria-valuemin={160} aria-valuemax={480} tabIndex={0} onPointerDown={resize.onPointerDown} onPointerMove={resize.onPointerMove} onPointerUp={resize.onPointerUp} onKeyDown={resize.onKeyDown} />}
      <div className="workspace-stack">
      <div className="workspace-main" ref={rightResize.container}>
      {profileOpen && <Suspense fallback={null}><ProfilePage auth={auth} project={project} sidebar={profileSidebar} onClose={showWorkspaceContent} /></Suspense>}
      {settingsView !== null && <Activity mode={settingsOpen ? "visible" : "hidden"}>
        <Suspense fallback={null}>
          <SettingsPage showCategories={settingsView === "expanded"} connected={account.connected} updates={updates}
            onClose={showWorkspaceContent} onHistory={() => { showWorkspaceContent(); setChatPage(selectedTool); setHistoryRequest(n => n + 1); }} />
        </Suspense>
      </Activity>}
      <section style={{ display: editorVisible ? undefined : "none" }} ref={fileDrag.editorArea} className={`editor-area${fileDrag.drop && fileDrag.drop.x === undefined ? " file-drop-active" : ""}`} aria-label="Editor">
        {(visibleTabs.length > 0 || fileDrag.drag) && <EditorTabs actions={designs.current ? <div ref={setDesignAIButtonContainer} /> : undefined} fileDrag={fileDrag} tabs={visibleTabs} active={activeTab} navigationEnabled={editorVisible && !shortcutsDisabled} onSelect={selectTab} onClose={close} />}
        {editor.active && !diffs.active && !research.active && !designs.active && !utilityTabVisible && <EditorBreadcrumbs key={editor.active} workspace={project.path} path={editor.active} actions={markdownActive ? <MarkdownViewSelect value={markdown.view} onChange={markdown.selectView} /> : undefined} onOpen={displayEditor.open} disabled={!!changes.pending || fileOperations.busy || actions.busy || !!sourceControl.working} />}
        {research.current && <div className="research-view-toolbar"><button type="button" className="research-sidebar-toggle" aria-label={sidebarVisible && activeTool === "research" ? "Hide Research sidebar" : "Show Research sidebar"} title={sidebarVisible && activeTool === "research" ? "Hide Research sidebar" : "Show Research sidebar"} aria-expanded={sidebarVisible && activeTool === "research"} aria-controls="workspace-sidebar" onClick={() => { activateTool("research"); setSidebar(activeTool !== "research" || !sidebar); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 4v16" /></svg></button>{research.current.kind !== "references" && <div className="research-view-modes" role="group" aria-label="Research view">{(["document", "both", "canvas"] as const).map(mode => <button key={mode} type="button" aria-pressed={(research.current?.view?.mode ?? "both") === mode} onClick={() => research.patch(research.current!.id, { view: { mode, split: research.current?.view?.split ?? 50 } })}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}</div>}{research.current.kind !== "references" && <div className="research-toolbar-actions" ref={setResearchAIButtonContainer} />}</div>}
        {editor.active && !editor.media && <EditorChatButton editor={editor.editorRef} onAdd={codingContext.addSelection} />}
        <div className="editor-surface">
          {devicesOpened && <Activity mode={devicesVisible || deviceAgent.control ? "visible" : "hidden"}>
            <Suspense fallback={null}><div hidden={!devicesVisible}><DevicesWorkspace sidebar={devicesSidebar} agent={deviceAgent} light={light} /></div></Suspense>
          </Activity>}
          {componentsOpened && <ComponentsWorkspace visible={componentsVisible} designs={designs.documents} preferredDesignId={componentDestination} onInsert={(node, designId) => { if (!designs.documents.some(design => design.id === designId)) return; setComponentDestination(designId); setComponentInsertion({ designId, node }); setDesignLibrary(null); designs.open(designId); }} />}{brandKitOpened && <BrandKitWorkspace workspace={project.path} projectName={project.name} visible={brandKitVisible} />}<div ref={editor.host} className="monaco-host monaco-component" style={{ visibility: editor.active && !editor.media && !markdownPreview && !diffs.active && !research.active && !designs.active && !utilityTabVisible ? "visible" : "hidden" }} />{markdownPreview && editor.active && editor.model && <Suspense fallback={<div role="status">Opening Markdown preview…</div>}><MarkdownPreview key={editor.active} workspace={project.path} path={editor.active} model={editor.model} onOpen={displayEditor.open} /></Suspense>}{editorVisible && editor.media && activeTab === editor.media && <MediaPreview key={editor.media} workspace={project.path} path={editor.media} />}{!activeTab && <EmptyEditor />}{designs.current && <Suspense fallback={<div>Opening design…</div>}><DesignWorkspace previews={canvasTools.previews} focusNodeId={designs.focusRequest?.designId === designs.current.id ? designs.focusRequest.nodeId : undefined} insertion={componentInsertion?.designId === designs.current.id ? componentInsertion.node : undefined} onInsertionStarted={() => setComponentInsertion(null)} layers={designLayers} setLayers={setDesignLayers} workspace={project.path} key={designs.current.id} document={designs.current} views={designs.views} canUndo={designs.canUndo} canRedo={designs.canRedo} onUndo={() => designs.undo(designs.current!.id)} onRedo={() => designs.redo(designs.current!.id)} busy={designs.busy} dirty={designs.dirtyPaths().includes(`design:${designs.current.id}`)} onApply={operation => designs.apply(designs.current!.id, operation)} onSave={() => { void designs.save(designs.current!.id); }} /></Suspense>}{research.current?.kind === "references" && <ResearchTemplates workspace={project.path} onUse={research.createFromTemplate} />}{research.current && research.current.kind !== "references" && <Suspense fallback={<div>Opening board…</div>}><ResearchWorkspace key={research.current.id} board={research.current} onChange={fields => research.patch(research.current!.id, fields)} onOpenSource={openResearchSource} /></Suspense>}<DesignAssistant key={`design:${project.path}`} open={designAIOpen} onOpenChange={setDesignAIOpen} visible={!!designs.current} buttonContainer={designAIButtonContainer} chat={{ sources: contextSources, designId: designs.current?.id, designDirections: { boards: research.boards, modelQuestions: designTools.modelQuestions, waiting: designTools.waiting, approve: designTools.approve, openBoard: id => { activateTool("research"); research.open(id); } }, onResearchTool: designTools.tool, workspace: project.path, projectName: project.name, activeFile: null, hasUnsavedFiles: () => false, onFilesChanged: () => {}, onOpenFile: () => {}, onReviewChanges: () => {}, onOpenResearchSource: openResearchSource }} /><ResearchAssistant key={project.path} open={researchAIOpen} onOpenChange={setResearchAIOpen} visible={researchAIReady} buttonContainer={researchAIButtonContainer} chat={{ sources: contextSources, researchBoardId: research.current?.id, codingChats, onOpenCodingSession: openCodingSession, onOpenResearchSource: openResearchSource, onResearchTool: researchTools, workspace: project.path, projectName: project.name, activeFile: editor.active, hasUnsavedFiles: () => editor.dirtyPaths().length > 0, onFilesChanged: () => { void editor.reloadCleanDocuments(); setTreeRevision(value => value + 1); sourceControl.refresh(); }, onOpenFile: ({ path, position }) => { activateTool("explorer"); void displayEditor.open(path, position); }, onReviewChanges: (review, provider) => setAgentReview({ review, provider, returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null }) }} />{diffs.current && !research.active && !designs.active && !utilityTabVisible && <GitDiffEditor workspace={project.path} tab={diffs.current} revision={sourceControl.revision} />}</div>
        {(designs.error || research.error || changes.error || editor.message || actions.notice) && <div className="workspace-message" role="status">{designs.error || research.error || changes.error || editor.message || actions.notice}<button aria-label="Dismiss message" onClick={() => { designs.setError(""); research.setError(""); editor.setMessage(""); actions.setNotice(""); changes.setError(""); }}>×</button></div>}
      </section>
      {browserOpened && <Suspense fallback={<div className="workspace-tool-placeholder">Opening browser…</div>}><BrowserWorkspace preview={preview} onTabsChange={setBrowserTabs} light={light} citation={browserCitation} onCitationClosed={closeResearchSource} visible={!panel && !agentReview && browserVisible && !(chatVisible && rightResize.full) && !changes.pending && !actions.busy} /></Suspense>}
      <aside id="workspace-right-sidebar" className="workspace-right-sidebar" aria-label="Right sidebar" hidden={!chatVisible} style={{ width: rightResize.full ? "100%" : rightResize.width }}>
        <div className="right-sidebar-resizer" role="separator" aria-label="Right sidebar width" aria-orientation="vertical" aria-valuemin={rightResize.min} aria-valuemax={rightResize.available} aria-valuenow={rightResize.width} tabIndex={0} onPointerDown={rightResize.onPointerDown} onPointerMove={rightResize.onPointerMove} onPointerUp={rightResize.onPointerUp} onPointerCancel={rightResize.onPointerUp} onLostPointerCapture={rightResize.onPointerUp} onKeyDown={rightResize.onKeyDown} onDoubleClick={rightResize.reset} />
        <WorkspaceChat onPreviewTool={(name, args, context) => (name === "build_device" ? deviceAgent.tool : preview.tool)(name, args, context)} onOpenResearchSource={openResearchSource} contextRef={codingContext.attach} contextDrop={codingContext.dropping || fileDrag.chatDrop} onAttachContext={attachEditorContext}
          sources={contextSources}
          fullscreen={rightResize.full} onToggleFullscreen={rightResize.toggleFullscreen} fullscreenDisabled={rightResize.available <= rightResize.min}
          collapseSessionsByDefault={rightResize.width <= 600 || rightResize.width < rightResize.available * 0.7}
          historyRequest={historyRequest} codingChats={codingChats} sessionStarter={sessionStarter} sessionRequest={sessionRequest} key={project.path} workspace={project.path} visible={chatVisible} projectName={project.name} activeFile={editor.active} hasUnsavedFiles={() => editor.dirtyPaths().length > 0} onFilesChanged={() => { void editor.reloadCleanDocuments(); setTreeRevision(value => value + 1); sourceControl.refresh(); }} onClose={() => setChatPage(null)} onOpenFile={({ path, position }) => { setChatPage(null); activateTool("explorer"); void displayEditor.open(path, position); }} onReviewChanges={(review, provider) => setAgentReview({ review, provider, returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null })} />
      </aside>
      </div>
      {terminals.sessions.length > 0 && <TerminalPanel workspace={project.path} terminals={{ ...terminals, visible: terminalVisible }} notify={editor.setMessage} />}
      </div>
    </div>
    {!editorVisible && actions.notice && <div className="workspace-message" role="status">{actions.notice}<button aria-label="Dismiss message" onClick={() => actions.setNotice("")}>×</button></div>}
    {agentReview && <AgentChangesReview {...agentReview} onClose={() => setAgentReview(null)} />}
    <footer className="workspace-status"><span>{editor.loading ? "Opening file…" : project.name}<button className="terminal-toggle" disabled={!!agentReview} aria-label="Toggle terminal" aria-pressed={terminalVisible} title="Toggle terminal (Ctrl+`)" onClick={toggleTerminal}>Terminal</button></span>{!panel && editor.active && !editor.media && !diffs.active && !research.active && !designs.active && !utilityTabVisible && !markdownPreview && <span>Ln {editor.cursor.line}, Col {editor.cursor.column} <span className="status-divider">UTF-8</span> {editor.language}</span>}</footer>
    {fileDrag.drag && <div className="file-drag-preview" aria-hidden="true" style={{ left: Math.max(8, Math.min(fileDrag.drag.x + 14, window.innerWidth - 248)), top: Math.max(8, Math.min(fileDrag.drag.y + 14, window.innerHeight - 48)) }}><FileIcon name={fileDrag.drag.path.split("/").pop()!} /><span>{fileDrag.drag.path.split("/").pop()}</span></div>}
    {changes.pending && <UnsavedDialog paths={changes.pending} working={changes.working} onChoose={changes.choose} />}
  </main>;
}
