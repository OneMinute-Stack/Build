import UpdateButton from "../workspace/UpdateButton";
import StorageManager from "./StorageManager";
import { useContext, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import ReleaseLink from "./ReleaseLink";
import { durations, savedApprovals, revoke, watchApprovals } from "../../services/settings/approvals";
import { availableFonts } from "../../services/settings/typography";
import { choices, codeFontSizeOptions, codeFontWeightOptions, fontSizeOptions, uiScaleOptions } from "../../services/settings/preferences";
import CodeColorSetting from "./CodeColorSetting";
import AccentColorSetting from "./AccentColorSetting";
import { buildVersion } from "../../services/settings/updates";
import type { useBuildUpdates } from "../../hooks/useBuildUpdates";
import { Choice, Group, Row, Select, SettingsContext, Switch, Toggle } from "./Controls";
import { useCrashReports, useTelemetryPreference } from "../../hooks/useReportSetting";
import { clearModelCache } from "../../services/chat/models";
import { clearRecentProjects } from "../../hooks/useRecentProjects";
import { clearWebsiteData } from "../../services/browser";
import { clearBrowserHistory } from "../../services/browserHistory";
import bolt from "../../assets/brand-bolt.svg";

export type Updates = ReturnType<typeof useBuildUpdates>;
export function UpdateSettings({ updates }: { updates: Updates }) {
  return <Group title="Updates">
    <Toggle field="updates" title={updates.manual ? "Check for updates automatically" : "Download updates automatically"}
      description={updates.manual ? "Check GitHub every 6 hours while a project is open. Downloads are manual." : "Check GitHub every 6 hours while a project is open. You choose when to install and restart."} />
    <Row title="Build releases" description={<span role="status">{updates.status}</span>}>
      <div className="pref-actions"><ReleaseLink />{updates.label && !updates.manual ? <UpdateButton settings updates={updates} /> :
        <button className="pref-action" disabled={updates.busy} onClick={updates.check}><RefreshCw className={updates.phase === "checking" ? "pref-spin" : ""} />Check now</button>}</div>
    </Row>
  </Group>;
}
export function GeneralSettings({ updates }: { updates: Updates }) {
  return <>
    <Group title="On startup">
      <Row title="When Build opens" description="Choose where to start when you launch Build without opening a folder." stacked>
        <Choice field="startup" label="When Build opens" options={choices.startup}>{option =>
          <svg className="pref-preview" viewBox="0 0 210 88" aria-hidden="true">
            <rect x="18" y="9" width="174" height="92" rx="6" fill="var(--ws-panel)" stroke="var(--ws-border)" />
            <path d="M18 23H192" stroke="var(--ws-border)" />
            {[26,32,38].map(x => <circle key={x} cx={x} cy="16" r="1.6" fill="currentColor" />)}
            {option === "Last project" ? <>
              <path d="M66 23V88 M32 23V88" stroke="var(--ws-border)" />
              <path d="M24 32h2m-2 10h2m-2 10h2m12-20h18m-14 7h16m-16 7h10m-10 7h13M77 34h18m4 0h17m-32 8h16m4 0h32m-45 8h34m-41 8h19m-26 8h13" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M77 34h18m9 8h32m-52 16h19" stroke="var(--ws-text)" strokeWidth="2.6" strokeLinecap="round" />
            </> : <>
              {[61,92,123].map(x => <g key={x}><rect x={x} y="36" width="26" height="22" rx="3" fill="var(--ws-raised)" stroke="var(--ws-border)" /><path d={`M${x+10} 47h6m-3-3v6`} stroke="currentColor" /></g>)}
              <path d="M62 67h58m-58 7h40m-40 7h51" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </>}
          </svg>}
        </Choice>
      </Row>
    </Group>
    <Group title="Language">
      <Row title="Interface language" description="Build currently ships in English."><span>English</span></Row>
      <Select title="Coding Agent replies" description="Automatic follows the language of your request." field="language" />
    </Group>
    <UpdateSettings updates={updates} />
  </>;
}
export function AppearanceSettings() {
  return <>
    <Group title="Color theme">
      <Row title="Workspace theme" description="System follows your device’s appearance." stacked>
        <Choice field="theme" options={choices.theme} label="Workspace theme">{option => <div className={`pref-swatch swatch-${option}`}><span aria-hidden="true">Aa</span></div>}</Choice>
      </Row>
      <AccentColorSetting />
    </Group>
    <Group title="Code appearance">
      <div className="pref-row pref-code-font">
        <Select title="Code font size" field="codeFontSize" options={codeFontSizeOptions} />
        <Select title="Code font weight" field="codeFontWeight" options={codeFontWeightOptions} />
        <p>Applies to the file editor and Git diffs. Available weights depend on the selected font.</p>
      </div>
      <CodeColorSetting />
    </Group>
    <Group title="Interface">
      <Select title="UI scale" field="zoom" description="Scale the entire desktop app." options={uiScaleOptions} />
      <Select title="Interface density" field="density" description="Adjust the spacing of workspace lists and tabs." />
    </Group>
  </>;
}
export function AboutSettings({ updates }: { updates: Updates }) {
  return <><div className="pref-about"><img src={bolt} alt="" /><div><strong>OneMinute Build</strong><p>Version {buildVersion}</p></div></div><UpdateSettings updates={updates} /></>;
}
export function EditorSettings() {
  const { values } = useContext(SettingsContext);
  const fonts = useMemo(availableFonts, []);
  const unavailable = !fonts.includes(values.font);
  return <>
    <Group title="Interface and editor typography">
      <Select title="Font family" field="font" options={unavailable ? [...fonts, { value: values.font, label: values.font + " (unavailable)" }] : fonts}
        description={unavailable ? "This font is unavailable on this device. Build is using a fallback." : "Applies to Build’s interface, chats and code editor."} />
      <Select title="Font size" field="fontSize" options={fontSizeOptions} />
    </Group>
    <Group title="Editing">
      <Select title="Tab size" field="tabSize" description="Spaces per indentation level." options={[2,4,8]} />
      <Toggle title="Word wrap" field="wordWrap" description="Wrap long lines to fit the editor." />
      <Toggle title="Format on save" field="formatOnSave" description="Apply the project formatter to supported files before saving." />
      <Toggle title="Auto-save" field="autoSave" description="Save edited files after one second of inactivity." />
    </Group>
  </>;
}
export function AgentSettings() {
  const { values, change } = useContext(SettingsContext);
  return <>
    <Group title="New coding chats">
      <Toggle title="Start in Plan mode" field="plan" description="Review a plan before implementation. Codex read-only mode takes priority." />
    </Group>
    <Group title="Coding, Research and Design AI">
      <Select title="Reasoning effort" field="effort" options={[...new Set([...choices.effort, values.effort])]}
        description="Models that don’t support your selection use their default without changing your preference." />
    </Group>
    <Group title="Instructions">
      <Row title="Custom instructions" description="Sent with coding requests across projects. Leave out secrets and credentials." stacked>
        <textarea aria-label="Custom instructions" rows={6} maxLength={4000} placeholder="For example, run the relevant tests after each change." value={values.instructions} onChange={e => change({ instructions: e.target.value })} />
      </Row>
    </Group>
  </>;
}
const approvalsPerPage = 10;
const approvalPages = (count: number) => Math.max(1, Math.ceil(count / approvalsPerPage));

export function PermissionSettings() {
  const [grants, setGrants] = useState(savedApprovals);
  const [page, setPage] = useState(1);
  const [failure, setFailure] = useState(false);
  const pages = approvalPages(grants.length);
  const start = (page - 1) * approvalsPerPage;
  const visibleGrants = grants.slice(start, start + approvalsPerPage);
  useEffect(() => {
    const refresh = () => {
      const next = savedApprovals();
      setGrants(next);
      setPage(current => Math.min(current, approvalPages(next.length)));
    };
    // Settings stays mounted while hidden, so catch up on approvals saved in the meantime.
    refresh();
    return watchApprovals(refresh);
  }, []);
  return <>
    <Group title="File access">
      <Select title="Codex sandbox" field="fileAccess" description="Read only restricts Codex file edits for subsequent coding requests." />
      <Row title="Claude Code" description="Set the permission mode in each coding chat."><span>Provider managed</span></Row>
    </Group>
    <Group title="Coding Agent approval requests">
      <Select title="Preferred approval duration" field="approvalDuration" options={durations.map(({ label, value }) => ({ label, value }))}
        description="Highlights your preferred choice. New requests still need your approval." />
      <Select title="Dependency installation" field="install" description="Recognized package manager install commands." />
      <Select title="Network requests" field="network" description="Web tools, network permission prompts and common download commands." />
    </Group>
    <Group title="Saved approvals">
      {grants.length === 0 && <Row title="No saved approvals" description="Choose a duration when Claude or Codex asks for access.">{null}</Row>}
      {pages > 1 && <div className="pref-row" role="group" aria-label="Saved approvals pagination">
        <span role="status">{start + 1}–{start + visibleGrants.length} of {grants.length} approvals</span>
        <div className="pref-actions">
          <button type="button" className="pref-action" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft /></button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="pref-action" aria-label="Next page" disabled={page === pages} onClick={() => setPage(page + 1)}><ChevronRight /></button>
        </div>
      </div>}
      {visibleGrants.map(grant => <Row key={JSON.stringify(grant)} title={grant.label}
        description={<span className="pref-approval-detail">{grant.conversation ? "Conversation " + grant.conversation : "Entire project"} · {grant.workspace}
          {grant.directory !== grant.workspace && <> · Folder {grant.directory}</>}</span>}>
        <button className="pref-action" aria-label={`Revoke ${grant.label} in ${grant.workspace}`} onClick={() => {
          try { revoke(grant); setFailure(false); } catch { setFailure(true); }
        }}>Revoke</button>
      </Row>)}
      {failure && <p role="alert">Build could not revoke this approval. Please try again.</p>}
    </Group>
    <p>These choices apply when a provider asks Build for approval. Commands that run without a prompt are governed by the provider’s sandbox.</p>
  </>;
}
function Action({ label, run, confirm = false }: { label: string; run: () => unknown; confirm?: boolean }) {
  const [status, setStatus] = useState("");
  async function perform() {
    // Most actions finish at once. Others say that they are working.
    try { const work = run(); if (work instanceof Promise) setStatus("Working…"); await work; setStatus("Done"); } catch { setStatus("Couldn’t complete this action"); }
  }
  return <div className="pref-actions">
    {status === "confirm" ? <><button className="pref-action" onClick={() => setStatus("")}>Cancel</button><button className="pref-action pref-danger" onClick={() => void perform()}>Confirm</button></> : <>
      {status && <span role="status">{status}</span>}<button className="pref-action" disabled={status === "Working…"} onClick={() => confirm ? setStatus("confirm") : void perform()}>{label}</button>
    </>}
  </div>;
}
export function IntelligenceSettings() {
  const { values, change } = useContext(SettingsContext);
  return <>
    <Group title="Project analyzer">
      <Toggle title="Index project imports" field="indexing" description="Follow JavaScript and TypeScript imports for hover details and Go to Definition." />
      <Row title="Exclude files and folders" description="Enter one folder name or project-relative path per line." stacked>
        <textarea aria-label="Exclude files and folders" rows={4} maxLength={4000} placeholder={"dist\ngenerated\nsrc/vendor"} value={values.exclusions} onChange={e => change({ exclusions: e.target.value })} />
      </Row>
    </Group>
    <Group title="Storage"><Row title="In-memory index" description="Build caches up to 100 imported files in this window. The index rebuilds on demand.">
      <Action label="Clear index" run={() => window.dispatchEvent(new Event("build-clear-index"))} />
    </Row></Group>
  </>;
}
export function PrivacySettings({ onHistory }: { onHistory: () => void }) {
  const analytics = useTelemetryPreference();
  const reports = useCrashReports();
  return <>
    {isTauri() && <StorageManager />}
    <Group title="Local data">
      <Toggle title="Remember recent projects" field="rememberProjects" description="Add opened projects to the recent list on this device." />
      <Row title="Recent projects" description="Remove saved shortcuts. Project files stay in place."><Action label="Clear list" run={clearRecentProjects} confirm /></Row>
      <Row title="Browser activity" description="Remove recently visited sites from Build’s browser home."><Action label="Clear activity" run={clearBrowserHistory} confirm /></Row>
      {isTauri() && <Row title="Website data" description="Sign out of every website in Build’s browser and delete its cookies and saved data. Downloaded files stay in place."><Action label="Clear website data" run={clearWebsiteData} confirm /></Row>}
    </Group>
    <Group title="Conversation history"><Row title="Coding chats" description="Review saved conversations or delete individual sessions from chat history."><button className="pref-action" onClick={onHistory}>Manage chats</button></Row></Group>
    <Group title="Telemetry"><Row title="Usage analytics" description="Share a random installation ID, operating system, Build version, the date analytics was enabled and daily active time. No chats, code, files, audio or account details. Pauses in the background and after one minute without interaction. Turning off clears unsent analytics on this device."><Switch label="Usage analytics" checked={analytics.value} disabled={!analytics.ready || analytics.saving} onChange={value => void analytics.change(value)} /></Row>
      <Row title="Crash reports" description="Report crashes, errors in Build’s interface, and failed starts and updates. Shares the type of error, its position in Build’s code, the Build version, operating system, processor type and a random ID. No chats, code, file names or account details. Turning off deletes unsent reports on this device."><Switch label="Crash reports" checked={reports.value.enabled} disabled={!reports.ready || reports.saving} onChange={value => void reports.change(value)} /></Row>
      {[analytics.error, reports.error].filter(Boolean).map(error => <p role="status" key={error}>{error}</p>)}
    </Group>
  </>;
}
export function AdvancedSettings() {
  const { values } = useContext(SettingsContext);
  const [status, setStatus] = useState("");
  const info = [`Build ${buildVersion}`, isTauri() ? "Desktop" : "Browser preview", navigator.platform, navigator.language, `${window.innerWidth} × ${window.innerHeight}`].join(" · ");
  return <>
    <Group title="Diagnostics">
      <Row title="System information" description={info}><button className="pref-action" onClick={async () => {
        try { await navigator.clipboard.writeText(info); setStatus("Copied"); }
        catch { setStatus("Copy failed"); }
      }}>{status || "Copy details"}</button></Row>
      <Toggle title="Debug details" field="debug" description="Show runtime and display details below and log workspace errors to the developer console." />
      {values.debug && <Row title="Runtime" description={navigator.userAgent} stacked><code>Device pixel ratio {window.devicePixelRatio} · {navigator.hardwareConcurrency} logical processors</code></Row>}
    </Group>
    <Group title="Cache management"><Row title="AI model catalog" description="Refresh provider listings on the next model lookup. Accounts and conversations are preserved."><Action label="Clear cache" run={clearModelCache} /></Row></Group>
  </>;
}
