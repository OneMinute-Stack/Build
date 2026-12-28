import { useEffect, useId, useState } from "react";
import { Zap } from "lucide-react";
import { useCodexAuth } from "../../hooks/useCodexAuth";
import { useClaudeAuth } from "../../hooks/useClaudeAuth";
import { useProviderSignIn } from "../../hooks/useProviderSignIn";
import type { useHarnessModels } from "../../hooks/useHarnessModels";
import { useModalDialog } from "../../hooks/useModalDialog";
import { modelKey, type HarnessModel } from "../../services/chat/models";
import SignInStatus from "../providers/SignInStatus";
import WorkspaceSelect, { type WorkspaceOption } from "./WorkspaceSelect";

function ChatGPTLogo() { return <span className="chat-model-logo" aria-hidden="true" />; }
function ClaudeLogo() { return <span className="chat-model-logo chat-model-logo-claude" aria-hidden="true" />; }

export function ClaudeSetup({ close }: { close: () => void }) {
  const dialog = useModalDialog();
  const auth = useClaudeAuth();
  return <dialog ref={dialog} className="unsaved-dialog claude-setup" aria-label="Connect Claude Code" onCancel={close}>
    <h2>Connect Claude Code</h2>
    <p>Claude Code opens your browser for sign-in and manages your credentials. Return to Build when you’re done.</p>
    {!auth.account.installed && !auth.account.pending && <p>Connecting will install Claude Code from Anthropic’s verified package.</p>}
    {auth.notice && <p role="status">{auth.notice}</p>}
    <SignInStatus provider="claude" embedded />
    <div className="unsaved-actions">
      <button type="button" onClick={close}>Close</button>
      {auth.account.pending ? <button type="button" disabled={auth.busy} onClick={() => void auth.cancel()}>Cancel sign-in</button>
        : auth.account.connected ? <button type="button" className="primary" onClick={close}>Connected</button>
        : <button type="button" className="primary" disabled={auth.busy || auth.restoring} onClick={() => void auth.login()}>Continue with Claude Code</button>}
    </div>
  </dialog>;
}

function FastModeDialog({ provider, onChoose }: {
  provider: HarnessModel["provider"]; onChoose: (enabled: boolean) => void;
}) {
  const dialog = useModalDialog();
  const heading = useId(), description = useId();
  const name = provider === "claude" ? "Claude" : "Codex";
  function finish(enabled: boolean) {
    dialog.current?.close();
    onChoose(enabled);
  }
  return <dialog ref={dialog} className="unsaved-dialog chat-speed-dialog" aria-labelledby={heading} aria-describedby={description}
    onCancel={event => { event.preventDefault(); finish(false); }}>
    <h2 id={heading}><Zap aria-hidden="true" /> Turn on Fast mode for {name}?</h2>
    <p id={description}>{provider === "claude"
      ? "Fast mode uses paid Claude credits or higher API rates per token."
      : "Fast mode can use more of your Codex allowance or credits for the same number of tokens."}
      {" "}It applies to all supported {name} models in this chat.</p>
    <div className="unsaved-actions">
      <button type="button" onClick={() => finish(false)}>Cancel</button>
      <button type="button" className="primary" onClick={() => finish(true)}>Turn on Fast mode</button>
    </div>
  </dialog>;
}

export default function ChatModelSelect({ harness, disabled, onSelect, fastMode, onFastModeChange }: {
  harness: ReturnType<typeof useHarnessModels>; disabled: boolean; onSelect: (model: HarnessModel) => void;
  fastMode: boolean; onFastModeChange: (enabled: boolean) => void;
}) {
  const [setup, setSetup] = useState(false);
  const [confirmSpeed, setConfirmSpeed] = useState<HarnessModel["provider"]>();
  const speedProvider = harness.model?.supportsFastMode ? harness.model.provider : undefined;
  useEffect(() => { setConfirmSpeed(undefined); }, [speedProvider, disabled]);
  const [loginAttempted, setLoginAttempted] = useState(false);
  const codex = useCodexAuth();
  useEffect(() => { if (codex.account.connected) setLoginAttempted(false); }, [codex.account.connected]);
  const connectCodex = () => { setLoginAttempted(true); void codex.login(); };
  const codexSignIn = useProviderSignIn("codex"), claudeSignIn = useProviderSignIn("claude");
  const codexLabel = codex.busy || codex.account.pending ? codexSignIn.short : "Continue with ChatGPT";
  const claudeLabel = claudeSignIn.pending ? claudeSignIn.short : "Continue with Claude";
  const codexDisabled = disabled || codex.busy || codex.restoring || codex.account.pending;
  const disconnected = harness.connections;
  const needsCodex = disconnected?.codex === false;
  const needsClaude = disconnected?.claude === false;
  const selectedDisconnected = !harness.model && (harness.selectedProvider === "claude" ? needsClaude : needsCodex);
  const loginButton = (provider: "codex" | "claude") => <div className="workspace-select" key={provider}>
    <button type="button" disabled={provider === "codex" ? codexDisabled : disabled}
      onClick={provider === "codex" ? connectCodex : () => setSetup(true)}>
      {provider === "codex" ? <ChatGPTLogo /> : <ClaudeLogo />}
      <span>{provider === "codex" ? codexLabel : claudeLabel}</span>
    </button>
  </div>;
  const options: WorkspaceOption[] = harness.models.map(model => ({
    value: modelKey(model), label: model.name, group: model.provider,
    icon: model.provider === "codex" ? ChatGPTLogo : ClaudeLogo,
  }));
  if (needsCodex) options.push({ value: "codex-login", label: codexLabel, group: "codex", icon: ChatGPTLogo, disabled: codexDisabled, action: connectCodex });
  if (needsClaude) options.push({ value: "claude-login", label: claudeLabel, group: "claude", icon: ClaudeLogo, action: () => setSetup(true) });
  return <>
    {selectedDisconnected && loginButton(harness.selectedProvider === "claude" ? "claude" : "codex")}
    {harness.models.length === 0 && !harness.loading && <>
      {needsCodex && !(selectedDisconnected && harness.selectedProvider !== "claude") && loginButton("codex")}
      {needsClaude && !(selectedDisconnected && harness.selectedProvider === "claude") && loginButton("claude")}
    </>}
    {(harness.models.length > 0 || (harness.loading && !selectedDisconnected)) && <WorkspaceSelect label="Chat model" menuClassName="chat-model-menu" options={options}
      value={harness.model ? modelKey(harness.model) : ""} disabled={disabled}
      selectedToggle={speedProvider ? {
        label: fastMode ? "Turn off Fast mode" : "Turn on Fast mode", active: fastMode, icon: Zap,
        action: () => fastMode ? onFastModeChange(false) : setConfirmSpeed(speedProvider),
      } : undefined}
      placeholder={harness.loading ? "Loading models…" : "Choose model"}
      title={fastMode ? `${harness.model?.name} · Fast mode on` : harness.model?.description} onOpen={() => harness.refresh()} onChange={key => {
        const model = harness.models.find(item => modelKey(item) === key);
        if (model && model !== harness.model) onSelect(model);
      }} />}
    {!harness.loading && harness.errors.length > 0 && <div className="workspace-select">
      <button type="button" title={harness.errors.join("\n")} disabled={disabled} onClick={() => harness.refresh(true)}>Retry models</button>
    </div>}
    {loginAttempted && !codex.account.connected && <>
      {codex.account.pending && <button type="button" className="agent-text-button" disabled={codex.busy} onClick={() => void codex.cancel()}>Cancel sign-in</button>}
      {!codex.account.pending && (codex.account.error || codex.notice) && <span className="agent-status" role="status">{codex.account.error || codex.notice}</span>}
    </>}
    {setup && <ClaudeSetup close={() => setSetup(false)} />}
    {confirmSpeed && !disabled && confirmSpeed === speedProvider &&
      <FastModeDialog provider={confirmSpeed} onChoose={enabled => {
        setConfirmSpeed(undefined);
        if (enabled) onFastModeChange(true);
      }} />}
  </>;
}
