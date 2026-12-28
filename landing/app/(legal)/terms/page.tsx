import Link from "next/link";

export const metadata = {
  alternates: { canonical: "/terms" },
  title: "Terms of Use | OneMinute Build",
  description: "Draft terms for using OneMinute Build and connected AI services.",
};

export default function TermsPage() {
  return (
    <>
      <h1>Terms of Use</h1>
      <p>
        These draft terms describe your responsibilities when using OneMinute
        Build, a desktop workspace from OneMinute Stack Inc.
      </p>

      <h2>Using Build</h2>
      <p>
        Only open projects you have permission to access and modify. Before
        sharing files with an AI provider, check that you have permission to
        share their contents, including any confidential or personal information.
      </p>

      <h2>Connected services</h2>
      <p>
        Codex and Claude Code require access through their respective providers.
        Each provider sets its own account requirements, pricing and usage limits.
        You are responsible for activity under your connected accounts.
      </p>

      <h2>Reviewing agent work</h2>
      <p>
        Agents can change files and run commands. Review proposed actions, keep
        backups of important work and test generated code before deploying it.
        AI output can contain errors or introduce security issues.
      </p>

      <h2>Privacy</h2>
      <p>
        Read the <Link href="/privacy">Privacy Policy</Link> for details about
        project data, voice transcription and usage analytics.
      </p>
    </>
  );
}
