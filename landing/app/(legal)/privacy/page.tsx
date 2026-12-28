export const metadata = {
  alternates: { canonical: "/privacy" },
  title: "Privacy Policy | OneMinute Build",
  description: "How OneMinute Build handles project data, AI requests, voice recordings and usage analytics.",
};

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p>
        This draft explains how OneMinute Stack Inc. handles information when you
        use the OneMinute Build desktop app.
      </p>

      <h2>Projects and AI providers</h2>
      <p>
        Build works with files on your device. When you use an AI agent, the
        provider you select may receive your prompt, attachments and relevant
        project files. Review the provider’s privacy settings before using an
        agent with sensitive material.
      </p>

      <h2>Voice transcription</h2>
      <p>
        When you stop a voice recording, Build sends the audio through its
        transcription service to OpenAI. You can edit the transcript before
        sending it as a prompt. Cancel the recording before upload to discard it.
      </p>

      <h2>Usage analytics</h2>
      <p>
        Release versions enable usage analytics by default. Reports include a
        random installation ID, the operating system (Windows, macOS or Linux),
        the Build app version, the date analytics was enabled, the usage date
        and an estimate of active time that day. They exclude your code,
        file names, prompts, audio and transcripts.
      </p>
      <p>
        To opt out, open Settings → Privacy &amp; Data and turn off Usage analytics.
        This clears the local ID and unsent totals. Reports already delivered
        remain unaffected.
      </p>
    </>
  );
}
