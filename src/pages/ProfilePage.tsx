import { Fragment, useState } from "react";
import { ChartNoAxesColumn, Gauge, RefreshCw, User, Users, X } from "lucide-react";
import HelpTooltip from "../components/HelpTooltip";
import ProjectTokens from "../components/profile/ProjectTokens";
import SignInStatus from "../components/providers/SignInStatus";
import { useModalDialog } from "../hooks/useModalDialog";
import { useOpenConversations, useProfile, type ProfileAuth } from "../hooks/useProfile";
import type { Project } from "../hooks/useProjectActions";
import type { Provider } from "../services/chat/native";
import { chatGPTPlanName, limitName, providers, refreshed, resetLabel, type Limit } from "../services/profile";
import "./ProfilePage.css";

const sections = [
  { title: "Plan usage", icon: Gauge },
  { title: "Connected accounts", icon: Users },
  { title: "Project tokens", icon: ChartNoAxesColumn },
] as const;
const providerIds: Provider[] = ["codex", "claude"];

function Disconnect({ provider, close, confirm }: { provider: Provider; close: () => void; confirm: () => void }) {
  const ref = useModalDialog();
  return <dialog className="unsaved-dialog" ref={ref} onCancel={close} aria-labelledby="disconnect-title">
    <h2 id="disconnect-title">Disconnect {providers[provider]}?</h2>
    <p>{provider === "codex" ? "This signs you out of ChatGPT in Build." : "This signs you out of Claude Code in Build and disables this connection."} Your project files and recorded usage will stay on this device.</p>
    <div className="unsaved-actions"><button onClick={close}>Cancel</button><button onClick={confirm}>Disconnect</button></div>
  </dialog>;
}

function UsageBar({ limit, now }: { limit: Limit; now: number }) {
  const used = Math.min(100, Math.max(0, limit.usedPercent));
  const label = limit.label || limitName(limit.windowDurationMins);
  return <div className="profile-limit"><div><strong>{label}</strong><small>{resetLabel(limit.resetsAt, now)}</small></div>
    <progress value={used} max={100} aria-label={label} />
    <strong>{used}% used</strong><span>{Number((100 - used).toFixed(2))}% left</span></div>;
}

export default function ProfilePage({ project, sidebar, auth, onClose }: {
  project: Project; sidebar: boolean; auth: ProfileAuth; onClose: () => void;
}) {
  const [selected, setPage] = useState(0);
  const [disconnect, setDisconnect] = useState<Provider>();
  const profile = useProfile(auth);
  const connected = providerIds.filter(id => id === "codex" ? auth.account.connected : profile.claude);
  const page = selected === 2 && !connected.length ? 0 : selected;
  const conversations = useOpenConversations(page === 1);
  const missing = providerIds.filter(id => !connected.includes(id));
  const signIns = { codex: auth, claude: profile.claudeAuth };
  const signingIn = (id: Provider) => signIns[id].busy || signIns[id].account.pending;
  const busy = profile.loading || providerIds.some(signingIn);
  const limits = [profile.limits?.primary, profile.limits?.secondary].filter((l): l is Limit => !!l && Number.isFinite(l.usedPercent));
  const loadingLimits = page === 0 && auth.account.connected && profile.loading && !limits.length;
  const plan = chatGPTPlanName(auth.account.plan) ?? chatGPTPlanName(profile.limits?.planType);
  const connect = (id: Provider) => <button key={id} disabled={signingIn(id)} onClick={() => void profile.change(id,true)}>
    <span className={"chat-model-logo chat-model-logo-" + id} />{id === "claude" ? "Sign in through Claude Code" : "Connect ChatGPT"}</button>;
  return <section className="profile-page" aria-label="Profile">
    <div className="profile-strip"><div><User />Profile<button aria-label="Close Profile" onClick={onClose}><X /></button></div></div>
    <div className="profile-body">
      <nav id="profile-sidebar" hidden={!sidebar} aria-label="Profile sections">
        <h2>Profile</h2>
        {sections.map(({ title, icon: Icon }, index) => index === 2 && !connected.length ? null : <div key={title}>
          {index === 2 && <small>Current project</small>}
          <button aria-current={index === page ? "page" : undefined} onClick={() => setPage(index)}><Icon />{title}</button>
        </div>)}
      </nav>
      <div className="profile-scroll" key={page}><div className="profile-content">
        {page === 2 ? <ProjectTokens key={JSON.stringify([project.path, connected])} project={project}
          codex={auth.account.connected} claude={profile.claude} /> : <>
          <header className="profile-heading">
            <div><h1>{sections[page].title}</h1><p>{page === 0 ? "Usage limits and reset times come from each provider when available." : "Manage the accounts Build uses to access your AI subscriptions."}</p></div>
            {page === 0 ? <button disabled={busy} onClick={() => void profile.refresh()}><RefreshCw />Refresh all</button> :
              connected.length > 0 && missing.length === 1 && connect(missing[0])}
          </header>
          {profile.error && <p role="alert">{profile.error}</p>}
          {providerIds.map(id => <Fragment key={id}>
            {signIns[id].notice && <p role="status">{signIns[id].notice}</p>}
            {(signIns[id].account.pending || signIns[id].account.error) && <section className="profile-card profile-sign-in" aria-label={providers[id] + " sign-in"}>
              <span className={"chat-model-logo chat-model-logo-" + id} /><SignInStatus provider={id} />
            </section>}
          </Fragment>)}
          {profile.loading && !loadingLimits && <p role="status">Refreshing account details…</p>}
          {!connected.length && !profile.loading && <section className="profile-card profile-empty">
            <Users /><h2>No accounts connected</h2>
            <p>Connect a provider to use it in Build and see available plan limits.</p><div>{missing.map(connect)}</div>
          </section>}
          {connected.map(id => {
            const codex = id === "codex";
            const name = providers[id];
            const subscription = codex ? plan ?? "ChatGPT" : profile.claudeAuth.subscriptionLabel;
            const sessions = conversations[id];
            const providerLimits = codex ? limits : profile.claudeUsage?.limits ?? [];
            const pendingLimits = profile.loading && !providerLimits.length;
            const refreshedAt = !codex && page === 1 ? profile.claudeAuth.checkedAt : profile.times[id];
            const age = profile.loading && !refreshedAt ? "Loading…" : refreshed(refreshedAt, profile.now);
            return <section className="profile-card profile-provider" key={id}>
              <header><span className={"chat-model-logo chat-model-logo-" + id} />
                <div><h2>{page === 0 ? subscription : name}</h2>
                  {page === 1 && <small>{codex ? auth.account.email || auth.account.name : profile.claudeAuth.account.email || "Native Claude Code connection"}</small>}</div>
                {page === 0 ? !pendingLimits && <span>{refreshedAt ? "Refreshed " + age.toLowerCase() : age}</span> : <span className="profile-connected">Connected</span>}
              </header>
              {page === 0 ? pendingLimits ? <p role="status">Loading plan usage…</p> : <>
                {providerLimits.map((limit,i) => <UsageBar key={i} limit={limit} now={profile.now} />)}
                {!providerLimits.length && <p>{codex ? "Plan limits aren’t available right now."
                  : profile.claudeUsage?.status === "unsupported" ? "Update Claude Code to view plan usage in Build."
                  : profile.claudeUsage?.status === "available" ? "Claude Code reports no usage limits for this account."
                  : "Claude Code couldn’t report plan usage right now. Refresh to try again."}</p>}
                {!codex && profile.claudeUsage?.status === "partial" && providerLimits.length > 0 && <p>Some usage limits aren’t available right now.</p>}
              </> : <>
                <dl><div><dt>Subscription</dt><dd>{codex ? plan ?? (profile.loading ? "Loading…" : "Unavailable") : subscription}</dd></div>
                  <div><dt className="profile-session-label">Active sessions
                    <HelpTooltip label="About active sessions" className="profile-session-help">Conversations open with this provider across all Build windows, including idle chats. Each conversation counts once.</HelpTooltip>
                  </dt><dd>{sessions == null ? "Unavailable" : sessions + (sessions === 1 ? " session" : " sessions")}</dd></div>
                  <div><dt>Last refreshed</dt><dd>{age}</dd></div></dl>
                <footer><button disabled={busy} onClick={() => void profile.refresh(id)}><RefreshCw />Refresh</button>
                  {!codex && profile.claudeAuth.account.outdated && profile.claudeAuth.account.authMethod === "claude.ai" &&
                    <button disabled={busy} onClick={() => void profile.claudeAuth.login()}>Update Claude Code for Build</button>}
                  {!codex && profile.claudeAuth.apiBilling && <button disabled={busy} onClick={() => void profile.claudeAuth.login()}>Sign in through Claude Code</button>}
                  <button disabled={busy} className="profile-disconnect" onClick={() => setDisconnect(id)}>Disconnect</button></footer>
              </>}
            </section>;
          })}
        </>}
      </div></div>
    </div>
    {disconnect && <Disconnect provider={disconnect} close={() => setDisconnect(undefined)} confirm={() => { setDisconnect(undefined); void profile.change(disconnect,false); }} />}
  </section>;
}
