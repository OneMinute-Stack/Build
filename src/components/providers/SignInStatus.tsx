import { useProviderSignIn } from "../../hooks/useProviderSignIn";
import { useSignInLink } from "../../hooks/useSignInLink";
import type { Provider } from "../../services/chat/native";
import "./SignInStatus.css";

/** Shows a running or failed sign-in. `embedded`: Connect and Cancel are already next to it. */
export default function SignInStatus({ provider, embedded = false }: { provider: Provider; embedded?: boolean }) {
  const signIn = useProviderSignIn(provider);
  const page = useSignInLink(provider, signIn.link);
  if (!signIn.pending) return signIn.error ? <div className="sign-in-status">
    <p role="alert" className="sign-in-error">{signIn.error}</p>
    {!embedded && <div className="sign-in-actions"><button type="button" onClick={() => void signIn.login()}>Try again</button></div>}
  </div> : null;
  const browser = signIn.step === "browser", cancelling = signIn.step === "cancelling";
  return <div className="sign-in-status">
    <header><strong role="status">{signIn.title}</strong>{signIn.download && <span>{signIn.download.percent}%</span>}</header>
    {!browser && <progress aria-label={signIn.title} max={100} value={signIn.download?.percent} />}
    {signIn.download && <div className="sign-in-details"><span>{signIn.download.size}</span>
      <span>{[signIn.download.speed, signIn.download.eta].filter(Boolean).join(" · ")}</span></div>}
    {page.isCopied ? <p>{page.takesCode ? "Link copied. Open it in any browser and sign in. Then paste the code from that page here."
      : "Link copied. Open it in a browser on this computer."}</p> : signIn.hint && <p>{signIn.hint}</p>}
    {page.takesCode && <form onSubmit={event => { event.preventDefault(); void page.submit(); }}>
      <input aria-label="Code from the sign-in page" placeholder="Paste the code" autoComplete="off" spellCheck={false}
        value={page.code} onChange={event => page.setCode(event.target.value)} />
      <button type="submit" disabled={!page.code.trim()}>Finish</button>
    </form>}
    {page.error && <p role="alert" className="sign-in-error">{page.error}</p>}
    {(browser || !embedded) && <div className="sign-in-actions">
      {browser && <button type="button" onClick={() => void signIn.login()}>Open sign-in page again</button>}
      {signIn.link && <button type="button" onClick={() => void page.copy()}>{page.isCopied ? "Copy link again" : "Copy link"}</button>}
      {!embedded && <button type="button" disabled={cancelling} onClick={() => void signIn.cancel()}>Cancel sign-in</button>}
    </div>}
  </div>;
}
