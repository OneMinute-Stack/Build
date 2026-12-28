import { useState } from "react";
import { ArrowUp, ChevronDown } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import type { useClaudeAuth } from "../../hooks/useClaudeAuth";
import type { ProfileAuth } from "../../hooks/useProfile";
import { chatGPTPlanName } from "../../services/profile";
import codexLogo from "../../assets/chatgpt-logo.svg";
import claudeLogo from "../../assets/claude-logo.svg";
import "./AgentConnections.css";

type Props = { auth: ProfileAuth; claude: ReturnType<typeof useClaudeAuth> };

export default function AgentConnections({ auth, claude }: Props) {
  const [selected, setSelected] = useState<"codex" | "claude" | null>(null);
  const providers = [
    {
      id: "codex", name: "Codex", logo: codexLogo, state: auth,
      detail: auth.account.connected
        ? `Signed in with ${chatGPTPlanName(auth.account.plan) ?? "ChatGPT"}`
        : "Use your ChatGPT plan",
      action: () => auth.codexAction(auth.account.pending ? "cancel_login" : "login"),
    },
    {
      id: "claude", name: "Claude Code", logo: claudeLogo, state: claude,
      detail: claude.account.connected
        ? claude.apiBilling ? "Using API billing" : claude.subscriptionLabel
        : "Sign in through Claude Code",
      action: claude.account.pending ? claude.cancel : claude.login,
    },
  ] as const;
  const active = providers.find(({ state }) => state.account.pending)
    ?? providers.find(({ id }) => id === selected);
  const notice = active && !isTauri() ? "Open the Build desktop app to connect your agents." : active?.state.notice;
  const example = providers.find(({ state }) => state.account.connected) ?? providers[0];

  return (
    <section className="tour-agents" aria-labelledby="tour-agents-heading">
      <h2 id="tour-agents-heading">Connect your agents</h2>
      <p>Each agent opens its own sign-in page in your browser.</p>
      <div className="tour-providers">
        {providers.map(({ id, name, logo, state, detail, action }) => (
          <div className="tour-provider" key={id}>
            <img src={logo} alt="" />
            <div><strong>{name}</strong><p>{detail}</p></div>
            {state.account.connected ? <span>Connected</span> : (
              <button
                aria-label={state.account.pending ? `Cancel ${name} sign-in` : `Connect ${name}`}
                disabled={auth.busy || claude.busy || state.restoring || (!!active?.state.account.pending && active.id !== id)}
                onClick={() => { setSelected(id); void action(); }}
              >
                {state.account.pending ? "Cancel" : state.busy || state.restoring ? "Please wait" : "Connect"}
              </button>
            )}
          </div>
        ))}
      </div>
      {notice ? <p className="tour-notice" role="status">{notice}</p> : (
        <div className="tour-example" aria-hidden="true">
          Build a checkout flow with Stripe and guest checkout
          <div>
            <span><img src={example.logo} alt="" />{example.name}<ChevronDown size={12} /></span>
            <ArrowUp size={28} />
          </div>
        </div>
      )}
    </section>
  );
}
