import { ArrowUp, ChevronDown } from "lucide-react";
import type { useClaudeAuth } from "../../hooks/useClaudeAuth";
import { useProviderSignIn } from "../../hooks/useProviderSignIn";
import type { ProfileAuth } from "../../hooks/useProfile";
import { chatGPTPlanName } from "../../services/profile";
import codexLogo from "../../assets/chatgpt-logo.svg";
import claudeLogo from "../../assets/claude-logo.svg";
import SignInStatus from "../providers/SignInStatus";
import "./AgentConnections.css";

type Props = { auth: ProfileAuth; claude: ReturnType<typeof useClaudeAuth> };

export default function AgentConnections({ auth, claude }: Props) {
  const signIns = { codex: useProviderSignIn("codex"), claude: useProviderSignIn("claude") };
  const providers = [
    {
      id: "codex", name: "Codex", logo: codexLogo, state: auth,
      detail: auth.account.connected
        ? `Signed in with ${chatGPTPlanName(auth.account.plan) ?? "ChatGPT"}`
        : "Use your ChatGPT plan",
    },
    {
      id: "claude", name: "Claude Code", logo: claudeLogo, state: claude,
      detail: claude.account.connected
        ? claude.apiBilling ? "Using API billing" : claude.subscriptionLabel
        : "Sign in through Claude Code",
    },
  ] as const;
  const notices = providers.filter(({ state }) => state.notice && !state.account.error);
  const example = providers.find(({ state }) => state.account.connected) ?? providers[0];
  const quiet = !notices.length && providers.every(({ state }) => !state.account.pending && !state.account.error);

  return (
    <section className="tour-agents" aria-labelledby="tour-agents-heading">
      <h2 id="tour-agents-heading">Connect your agents</h2>
      <p>Each agent opens its own sign-in page in your browser.</p>
      <div className="tour-providers">
        {providers.map(({ id, name, logo, state, detail }) => {
          const { pending, connected, error } = state.account;
          const cancelling = signIns[id].step === "cancelling";
          return <div className="tour-provider" key={id}>
            <img src={logo} alt="" />
            <div><strong>{name}</strong><p>{detail}</p></div>
            {connected && !pending ? <span>Connected</span> : (
              <button
                aria-label={pending ? `Cancel ${name} sign-in` : `Connect ${name}`}
                disabled={state.busy || state.restoring}
                onClick={() => void (pending ? state.cancel() : state.login())}
              >
                {cancelling ? "Cancelling…" : pending ? "Cancel" : state.busy || state.restoring ? "Please wait" : error ? "Try again" : "Connect"}
              </button>
            )}
            {(pending || error) && <SignInStatus provider={id} embedded />}
          </div>;
        })}
      </div>
      {notices.map(({ id, state }) => <p className="tour-notice" role="status" key={id}>{state.notice}</p>)}
      {quiet && (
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
