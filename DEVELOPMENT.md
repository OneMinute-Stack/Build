# Developing OneMinute Build

[Product overview](README.md) · [Contributing](CONTRIBUTING.md) · [Development](#development) · [End-to-end tests](#end-to-end-tests) · [Signed updates](#signed-desktop-updates) · [Agent setup](scripts/agents/README.md)

The desktop app uses Tauri with a Rust backend and a React and TypeScript interface.

## Development

Install Node.js, pnpm, Rust, and the [Tauri prerequisites for your platform](https://v2.tauri.app/start/prerequisites/).
Run these commands from the repository root.

```sh
pnpm install
pnpm tauri dev
```

`pnpm dev` serves a browser preview. Real sign-in requires the Tauri desktop app.

For macOS development with voice, create an **Apple Development** certificate in
Xcode → Settings → Accounts → your Apple account → Manage Certificates. A Personal
Team can provide development signing without a paid distribution membership.
Run `pnpm dev:macos:setup` once; with multiple certificates, set
`BUILD_DEV_SIGNING_IDENTITY` to the desired name or fingerprint for that command.
The selected public identity is saved in the ignored `.macos-signing.local` file;
its private key remains in Keychain. `pnpm tauri dev` then signs each Rust rebuild
before starting it. Run native `cargo run` commands from `src-tauri` so Cargo
loads the same runner configuration. Windows and Linux use their existing runners.

Use the same signing Team ID across development rebuilds. Ad hoc signatures and
self-signed local certificates do not preserve login Keychain access across code
changes. If an older build already created the installation credential, click
**Authorize access** in the voice notice and approve the macOS request once with
**Always Allow**. This grants the signed app access to the existing key; it does
not create a new installation or reset quotas. Ordinary launches never request
interactive Keychain access. Locked storage or invalid signing shows an explicit
voice notice before recording rather than a generic transcription failure.

### End-to-end tests

`pnpm e2e` builds a separate test copy of the app and uses it like a person would,
on macOS, Windows and Linux. Pull requests, `master` and every release command must
pass it. New features need a journey. See [e2e/README.md](e2e/README.md).

### Signed desktop updates

Use `pnpm release:desktop` for every distributed build, including the first
one. A plain `pnpm tauri build`, development builds and browser previews use
manual downloads. Existing installations need a one-time manual upgrade to a
build with the updater public key.

1. Generate a dedicated signing key **once**, outside this repository, with
   `pnpm tauri signer generate -w ~/.tauri/oneminute-build.key`. Protect it
   with a password and back up the key pair and password securely. Use the
   same pair for all platforms and subsequent versions. This key is separate
   from Apple or Windows code signing.
2. In the publisher's environment, set `BUILD_UPDATER_PUBLIC_KEY` to the
   contents of the generated `.pub` file, `TAURI_SIGNING_PRIVATE_KEY` to the
   absolute private key path or its contents, and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to its password. Keep secrets out
   of the repository, the app's environment files and GitHub release assets.
3. Set the same higher `X.Y.Z` version in `package.json`,
   `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`. Refresh
   `src-tauri/Cargo.lock` with `cargo check` from `src-tauri`.
   Set the matching version, highlights and details in
   [releaseNotes.json](src/services/settings/releaseNotes.json). Build shows
   these offline after an upgrade. If the version differs, the dialog links
   to the installed version’s GitHub release instead of showing old notes.
4. For GitHub Actions, add the public key as the repository variable
   `BUILD_UPDATER_PUBLIC_KEY`. In each of the `windows-signing` and
   `linux-signing` environments, restrict deployments to the `master` branch
   and add the two Tauri secrets from step 2. Use the same key in both.
5. Merging or pushing a higher desktop version in the root `package.json`
   to `master` automatically releases Windows and Linux in parallel. Each
   platform must pass its own tests and signing checks before publishing.
   **Desktop version change** compares the version before the entire push
   with the checked-in version. Dependency-only edits, unchanged versions
   and downgrades do not start builds. Other pushes and pull requests
   remain opt-in. GitHub may list a skipped **Desktop release** run
   alongside the automatic workflow.

   To override automatic selection, start the final commit subject on the
   destination branch with one of these markers. For a merge commit, edit
   its subject in GitHub's merge dialog. A marker in the PR body has no effect.

   | Prefix | What runs |
   | --- | --- |
   | `[ci]` | Tests on Windows and Linux |
   | `[ci windows]`, `[ci linux]`, `[ci macos]` | Tests on the specified system |
   | `[release windows]`, `[release linux]` | Tests, signing and publishing for that system on `master` |
   | `[release windows-linux]` | Windows and Linux in parallel on `master` |

   For example, `[release linux] Fix startup on Ubuntu` ships the checked-in
   version only if it is newer than the last Linux release. A release always
   requires passing tests and package checks. macOS publishing is manual.

#### Releasing one platform

In **Actions → Desktop release → Run workflow**, select `master`, then
`windows`, `linux`, `macos` or `windows-linux`. Set the optional version
to a higher X.Y.Z for the chosen platform. A blank version uses the value
from `package.json`. Check **Publish** to ship, or leave it unchecked to
keep signed test artifacts only. For example, to ship just Windows, run

```sh
gh workflow run desktop-release.yml --ref master -f platform=windows -f version=0.1.1 -f publish=true
```

A manual version changes only the runner's checkout for testing and packaging.
The next shared version bump must exceed a platform's published version to
update that platform. A release such as `windows-v0.1.1` includes only the
Windows installer, manifest and checksums. To retry a failed feed update
after publishing, rerun the failed job on the same commit.

The updater reads its own signed package information from a manifest on
`updates-windows`, `updates-linux` or `updates-darwin`. These branches are
managed by the publishing job and contain only the platform manifest.
The landing page's `/download/<filename>` route uses those feeds and redirects
to the matching versioned GitHub asset. Anonymous downloads and update checks
need a public repository. Never embed a GitHub token in a client.

macOS on Apple silicon is manual only. Before enabling it, restrict the
`macos-signing` environment to `master` and add the Tauri secrets, a
base64-encoded Developer ID Application .p12 as `APPLE_CERTIFICATE`, its
`APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`,
`APPLE_PASSWORD` and `APPLE_TEAM_ID`. See the macOS section below.

With automatic updates enabled, Build checks every 6 hours while a project is open,
downloads the matching package and verifies its signature and version.
**Settings → General → Check now** also checks and downloads on demand.
**Install & restart** in the header or Settings installs the verified update
and relaunches Build. Save changes in every window first. Finish terminal
tasks before restarting. The OS may request installation permissions.

### Windows signing

Windows uses Microsoft Artifact Signing for the app and NSIS installer, then
Tauri signs the finished installer for the updater. Development builds never
call Microsoft. No signing certificate or Azure client secret is stored here.

1. Create a GitHub environment named `windows-signing`. Restrict deployments to
   the protected `master` branch and set a required reviewer where available.
   Protect changes to workflows and release scripts as well. Any job allowed
   to assume this environment’s identity can request signatures.
2. On GitHub, run **Check Windows signing connection** from `master` with
   **Verify Azure login** unchecked. The job summary displays the exact
   [OIDC subject](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims),
   including any numeric IDs used by this repository. This step requires no
   Azure credentials and does not check out or build the app.
3. Create a dedicated [user-assigned managed identity](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect)
   and grant **Artifact Signing Certificate Profile Signer** on the
   [specific Public Trust profile](https://learn.microsoft.com/en-us/azure/artifact-signing/tutorial-assign-roles).
   Add a federated credential to that identity with the subject from step 2,
   issuer `https://token.actions.githubusercontent.com` and audience
   `api://AzureADTokenExchange`. Never use a wildcard or pull-request subject.
4. In that GitHub environment, add secrets `AZURE_CLIENT_ID` (the identity's
   client ID), `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID`. Repeat the
   connection check with **Verify Azure login** checked. This verifies Azure
   login and token acquisition. Only an actual signing request exercises
   permission to use the profile.
5. Add the environment secret `AZURE_SIGNING_METADATA` with this JSON, using the
   account's regional URI, account name and certificate profile name.

   ```json
   {
     "Endpoint": "https://<region>.codesigning.azure.net/",
     "CodeSigningAccountName": "<account>",
     "CertificateProfileName": "<profile>"
   }
   ```

6. Configure the Tauri updater variable and secrets described in
   [Signed desktop updates](#signed-desktop-updates). The Windows job in
   **Desktop release** timestamps binaries with SHA-256 and verifies each
   signature with SignTool before uploading the Windows x86-64 installer.

For a local Windows release, install the x64 Windows SDK SignTool, .NET 10,
Azure CLI and [Microsoft.ArtifactSigning.Client 1.0.151](https://www.nuget.org/packages/Microsoft.ArtifactSigning.Client/1.0.151).
Set `WINDOWS_SIGNTOOL_PATH` to the absolute path of `signtool.exe` and
`AZURE_ARTIFACT_SIGNING_DLIB` to the matching `bin\x64\Azure.CodeSigning.Dlib.dll`.
Use `az login` with the profile signer role. Put the three metadata fields in
the ignored `scripts/windows-signing.local` file or set `AZURE_SIGNING_METADATA`.
Use `pnpm release:desktop` when approved. Do not modify the installer after
Tauri creates the updater signature.

### macOS production release

Run `pnpm release:macos` on a Mac with an active Apple Developer membership and
your **Developer ID Application** certificate plus its private key installed in
Keychain. Set `APPLE_SIGNING_IDENTITY` to that certificate's full name. Keep the
same publisher identity and `com.oneminutestack.build` bundle identifier across
updates so macOS can recognize the app that owns its installation key.

Provide Tauri's notarization credentials through the release environment:
`APPLE_ID`, `APPLE_PASSWORD` (an app-specific password), and `APPLE_TEAM_ID`, or
`APPLE_API_KEY`, `APPLE_API_ISSUER`, and `APPLE_API_KEY_PATH`. Do not commit these
values or put them in the desktop app's environment files. See
[Tauri's signing instructions](https://v2.tauri.app/distribute/sign/macos/).

The release command checks signing prerequisites, sets the public backend URL to
`https://api.oneminute.build`, and runs Tauri's signed/notarized app and DMG build.
The macOS bundle includes the microphone entitlement for hardened runtime.
Development with `pnpm tauri dev` uses the separate Apple Development identity
above; it does not require distribution or notarization credentials.

Ordinary installation Keychain operations are noninteractive. With an unlocked Keychain
and a consistently signed app, the app can read its own key without a password
prompt. Locked or inaccessible storage still makes authentication unavailable;
Build never replaces an inaccessible key or falls back to plaintext storage.
The development and production Keychain entries are separate. Normal OS
microphone consent is still required when a user first records audio.

Before publishing, verify dictation in the signed `.app`, quit and reopen it, then
install a newer build signed by the same publisher. Confirm that voice still
works without a Keychain dialog and that the installation identity persists.
An ad hoc development build cannot validate this production update behavior.

### Voice dictation

Voice follows this path: the composer records and converts audio to WAV locally,
Rust forwards it to the Cloudflare Worker, and the Worker calls OpenAI with its server-side API key. Development
and packaged desktop builds use the same route. No OpenAI credentials are stored
or requested by the desktop app.

For local voice development, run the Cloudflare Worker on port 8788 with its
OpenAI and authentication secrets configured. Voice and telemetry need no separate origin server. See the [backend guide](backend/README.md)
for setup and limits.
Development builds default to `BUILD_BACKEND_URL=http://127.0.0.1:8788`.
`pnpm release:desktop` sets `BUILD_BACKEND_URL=https://api.oneminute.build`.
Only that public URL is compiled into the desktop. Release traffic requires HTTPS.
Opened projects' environment files are never consulted.

Rust creates an installation-specific Ed25519 key at runtime and persists it in
macOS Keychain, Windows Credential Manager, or Linux Secret Service using `keyring`.
If secure storage fails, voice authentication fails; there is no plaintext fallback.
Usage analytics and crash reports use a second key, unrelated to the first one. It is a
file that only the user can read, because broken credential stores and unsigned macOS
builds must be able to report too. Its tokens cannot use voice.
The private key never goes to the frontend or server. A signed one-use challenge
obtains a five-minute scoped access token, renewed automatically using the same key.
Tokens stay in memory; signed requests bind the token, URL, method, content type,
body digest and voice request ID. This is anonymous installation authentication,
not an account system or evidence that the installation is trustworthy.

The Worker uses native Cloudflare bindings to throttle authentication, registration,
token renewal, telemetry and voice. A Durable Object uses native key-value storage
and atomic transactions for replay protection and
strict voice quotas (200 minutes per UTC day, 600 per week, resetting Monday). The Worker
validates the WAV sample bytes and accounts for their duration before calling OpenAI. No shared client
secret, OAuth provider, user account, or login UI is used. Server signing keys and
provider API keys remain server-side. Voice is enabled with per-installation time
quotas; spending controls are managed with the provider, not application-level dollar caps.

Use the microphone beside the composer's attachment buttons. Stop transcribes the
completed recording and appends editable text; it never submits the prompt. Cancel
before upload discards the recording. Cancelling after submission ignores the
result but cannot guarantee cancellation of provider processing or billing.
Voice stays disabled while no AI account is connected.

Recordings are limited to five minutes and 10 MiB. On macOS and Windows, Build selects
WebM/Opus, MP4/AAC, or Ogg/Opus according to webview support, then uses Web Audio
locally to decode, resample and encode mono 16 kHz, 16-bit PCM WAV. On Linux it records
that format directly, because many systems lack the codecs. No extra package, external
codec executable or temporary audio file is used. The AppImage brings its own GStreamer
plugins (`bundleMediaFramework`), as those of the system may be too new for it. The Worker validates WAV structure and
actual sample count; client-supplied duration claims are never trusted. Audio and
transcripts are not logged.

Local voice activity detection skips recordings without detected speech. A valid
empty provider transcript also shows “No speech detected”. Other failures retain
“Voice transcription unavailable now”. Transcription uses OpenAI's
[audio transcription endpoint](https://developers.openai.com/api/docs/guides/speech-to-text/)
with `gpt-transcribe`, without a language override or rewriting prompt.

The former desktop-only development usage ledger is no longer used. The backend
uses Worker admission limits and strict per-installation time quotas. Provider
billing controls are managed separately in the provider account.

### Minimal usage analytics

Rust sends only these fields to the same backend's `POST /v1/telemetry` route:

- `installationId`: a random UUID generated locally, unrelated to accounts or hardware.
- `firstLaunchDate`: the UTC date analytics first became enabled on this installation.
- `date`: the UTC usage day.
- `activeSeconds`: the cumulative active foreground seconds for that day.
- `os`: the desktop OS family (`windows`, `macos` or `linux`).
- `buildVersion`: the Build release number, such as `0.1.1`.

Each daily total keeps the OS and Build version that last ran on that day.
Retrying a saved report of an earlier day after an upgrade preserves those values.
Older reports omit both fields. Deploy the backward-compatible Worker before
releasing a desktop build that sends them.

No chat text, code, filenames, project paths, browser URLs, audio, transcripts,
keystrokes, account identifiers, hardware identifiers, or provider credentials are
included. The frontend sends Rust only an activity boolean; Rust checks that the
window is focused, visible, and not minimized. A five-second heartbeat counts time
only during recent interaction, pausing after one minute of inactivity. Window
switches, missing heartbeats, and sleep/clock gaps over ten seconds add no time.
This is an approximate active-use metric, not exact attention measurement; passive
reading after the idle cutoff and interactions inside isolated embedded webviews
can be undercounted. Multiple IDE windows in the same process do not multiply time.

Every report is a stored row, so there are few of them: one at the first launch, one
when a day first has active time, and the day's final total when Build runs on a later
day. The total of someone's last day is therefore too low. The first launch after an update
also reports the new `buildVersion` at once, even without activity. Totals of earlier days
that are still waiting are sent right before it, so the most recent report of an installation
has its current version. If the delivery fails, Build tries again every five minutes and at
the next launch. A small local JSON file retains up to seven UTC days of totals for offline
retry, saves every thirty seconds and on normal exit, and never stores input events.
Abrupt termination can lose the last thirty seconds. The Worker forwards each report
to the OML v2 endpoint and returns HTTP 202 after a successful response.
Use the maximum per installation per day when reporting cumulative samples.
An upgrade during the day does not reset the total. For daily active installations,
count distinct installation IDs with positive active time on the usage date.

Usage analytics is on by default in release builds. Change
it in **Settings → Privacy & Data → Usage analytics**. Turning it off stops collection,
cancels pending uploads where possible, and clears the local ID and unsent totals;
previously delivered reports are not deleted. Enabling again creates a fresh ID.
Development and CI runs skip both reporting systems before opening any local state.
Set `BUILD_DISABLE_REPORTS=1` when manually testing a packaged build. The Linux
package smoke tests do this automatically. Only reporting-specific E2E journeys
opt in with `BUILD_E2E_REPORTS=1`, using a temporary profile and local mock server.

Set `ONE_MINUTE_LOGS_API_KEY` only as a Worker secret to forward reports directly
to OML. `NODE_ENV` is a regular Worker variable: development locally and production
for the deployed API. The Worker adds no automatic HTTP request logging. Source IPs
are necessarily visible to the receiving infrastructure but are not added to
analytics payloads; hosting/proxy access-log retention is configured separately.
First launches estimate installations, not unique people or installer downloads.
Download counts must come from the release host/CDN.

### Crash reports

`src-tauri/src/diagnostics/` reports problems that the user cannot easily report, through
the same backend's `POST /v1/diagnostics` route:

| Problem | How it is found |
| --- | --- |
| Failed start | A panic before the interface answers, a start that never finished, or no interface after 60 seconds |
| Crash | A panic, or a session file that a closed Build should have removed |
| Interface process stopped | The system's WebView reports it |
| Interface error | An error that nothing handled, or one that replaced the page |
| Failed update | The download, its signature or the installation failed, or the version did not change |

A report has a fixed problem name, the time, Build and system version, processor type,
whether a macOS build is signed, the last step of the start and, if known, the position
in Build's or a library's code and a Windows error code. Error texts are left out, because
they can contain anything. The only exception are texts written in the source code itself.
`event.rs` checks these rules before a report is saved, and the backend checks them again.
A random key signs the reports. The backend turns it into an ID that cannot be connected
to usage analytics in the logs.

Reports wait as small files in the app's local data folder under `diagnostics`: at most
200, for up to seven days. One background thread sends them in batches 20 seconds after
the start. It sleeps while there is nothing to send, and waits from one minute up to six
hours after a failure. A start that fails tries to send its report at once, for up to three
seconds. The same problem is reported once per session, and a session reports at most 20.

Crash reports are on by default in release builds and disabled in development. Nothing is sent
until the setting was on screen, in the introduction or in a one-time notice. Change it in
**Settings → Privacy & Data → Crash reports**. Turning it off deletes waiting reports and
the key.

- A forced quit looks like a crash without a panic, so `unexpected_exit` is only a warning.
  A restart or power loss of the computer is recognized and not reported.
- Crashes in native libraries end the process without a panic. They are noticed at the next
  start, without a position.
- To add a problem, call `diagnostics::report` with an existing kind and a new fixed name.
  A new kind also needs an entry in `backend/worker/diagnostics.ts`. Deploy that first.

## Connecting agents

Build discovers existing native Codex and Claude Code installations, including
Homebrew and NVM, without loading shell profiles. Connect installs a missing
provider in Build's local data directory using its official pinned platform
package. The packaged bridge includes Node.js. No global npm install or PATH
configuration is required. See [agent setup](scripts/agents/README.md).

“Continue with Codex” starts the official Codex app-server over local stdio. The
native backend initializes it, requests `account/login/start` with `type: chatgpt`,
validates the returned HTTPS login hostname, and opens the system browser. Codex
owns the OAuth callback, token exchange, persistence, and refresh. Complete sign-in
in the browser and return to the app; it polls for completion. Attempts can be
cancelled and expire after ten minutes. Native requests time out after 30 seconds.

Onboarding offers both providers and can be skipped. The home screen lets users
open, create, or clone a project without signing in. Users can connect and
disconnect accounts in **Profile**.

### Local credentials

- A separate Codex home lives under Tauri's local application-data directory in
  `com.oneminutestack.build/codex` (platform-dependent parent directory).
- Codex is started with `cli_auth_credentials_store="keyring"`. Credentials use
  the OS credential store; failure does **not** fall back to plaintext auth files.
  macOS uses Keychain; other platforms need a working supported OS credential store.
- This directory isolates the keychain namespace from the user's ordinary Codex
  CLI login. On Unix its permissions are restricted to the current user.
- Access and refresh tokens never cross the Tauri IPC boundary into React. The UI
  receives only connection state, account email, display name, plan, and sanitized errors.
- Build reads the optional `displayName` through `accountSession/list`.
  The local `profile.json` cache holds names for 24 hours and missing names or
  lookup failures for five minutes. Sign-out clears the cache.
- `codex_logout` removes this application's saved credentials through Codex.
- Tokens are not saved in localStorage/sessionStorage or sent to a OneMinute
  backend. Authentication and future Codex inference requests still communicate
  with OpenAI; local credential storage does not mean offline inference.

Authentication follows the official [app-server protocol](https://developers.openai.com/codex/app-server/)
and [credential storage configuration](https://developers.openai.com/codex/auth/).
Claude Code delegates browser sign-in and status checks to its native CLI.

### Independent agent sessions

Each chat owns a separate native worker, event channel, approval queue, and
conversation. The main agent and Research AI can run concurrently with the same
provider or different providers. Navigation selects a retained session instead of
closing its worker. Returning to an already-open conversation does not issue another
native resume. Stopping one response does not stop other agents.

A small detached transport process owns each provider's stdio connection. Window
closure, workspace changes, webview reloads, and app restarts detach UI proxies;
they do not interrupt a running turn. Reopening a saved conversation
reattaches using its original provider/session identity. UI approvals and Build
artifact tool requests wait for reattachment. Work requiring those UI tools cannot
finish while Build is closed. OS restarts or provider crashes require a native
resume from saved history; they cannot preserve a running process.

Nothing stays behind for good (`src-tauri/src/agent_worker/lifetime.rs`). A worker
without a chat ends one minute after its turn, including the turns of other agents
it started. Reopening the conversation then resumes it natively in a new worker. Dev
servers and other commands that the agent left running keep their worker while Build
is open, and end with it about a minute after Build has quit. A program that the
agent detached from its own command, for example with `nohup … &`, no longer belongs
to it and stays. A turn that waits for an answer, or has gone silent, ends after a
day without a chat. Workers see that Build is open by a lock on `build.lock`,
which the system releases even after a crash. Workers of Build 0.1.4 and older never
end by themselves, so Build asks them to when it starts. Busy ones refuse and are
asked again at the next start.

Workers start lazily. Local endpoints bind only to loopback and require a random
secret stored in owner-only app data, separate from process arguments. Metadata
under `agent-workers` maps workspace, provider, profile, and conversation IDs to
workers. No provider credentials are put in these endpoint files. Explicit deletion
rejects running sessions and shuts down an idle owner before deleting history.
A conversation has one attached UI owner; independent conversations run concurrently.

Research AI is one chat for all boards of a project. Opening, closing or deleting
a board never changes or ends a conversation. Each message remembers the board
that was open when it was sent, and the tools report that one as the active board.
Minimizing the chat or switching views keeps the worker alive. Versions up to
0.1.4 kept separate conversations per board. Those are in the same list, and their
saved `boardId` or `board` is only kept so that those versions still find them.

Research AI can start a coding session with `research_start_coding_session`, but only
when the user asks for it. The tool works only during a turn, and its `request` must
quote the user's latest message. The session runs in the background with the model and
permissions of any new coding chat, and the answer links to it (`#coding/<provider>/<id>`).
A new coding session has not seen the research conversation, so the prompt carries
everything it needs.

The user can also add coding chats to a Research AI message with `@Context` or by
pasting a copied conversation. Listing and reading them needs coding connections, so
the Coding Agent's chat shares both through `codingChats.ts`, even while it is hidden.
Nothing is listed before the user opens `@Context`, and nothing is read before the
message is sent. The model that receives the message writes the summary of a long chat.

Codex fixes a thread's tools when it starts. Research threads from before a tool was
added get it from a local server when they are resumed (`preview_mcp.rs`).

Codex workers share Build's existing private `CODEX_HOME` and authentication.
Claude workers use `CLAUDE_CONFIG_DIR` under the application's local data directory
(`claude`), keeping new session history separate from the standalone Claude CLI.
Existing history in the user's default Claude directory is not imported. Claude
also supports API or cloud-provider configuration through its native CLI.
These local session directories do not prevent providers from processing requests
or applying shared account limits. Concurrent edits to the same files are not
serialized by this transport layer.

### Research AI runtime

Research AI supports both Codex and Claude Code. The following notes cover the
Codex runtime and its conversation archives. See [agent setup](scripts/agents/README.md)
for the Claude Agent SDK integration and native session storage.

Codex research uses Build's authenticated Codex app-server with the advisor prompt in
`src-tauri/src/research_advisor.txt` as its base instructions. Live web search is
enabled, and responses are instructed to link supporting sources and disclose
uncertainty. Shell execution, subagents, apps/plugins, hooks, memory injection,
configured MCP servers, and automatic project instructions are disabled for this
profile. It remains a Codex runtime, not a direct inference API.
The code-mode tool bridge and its host remain enabled: the installed model uses
that bridge for dynamic research tools. Disabling the host caused actual tool
calls to fail with `code-mode host is disabled`. A temporary authenticated smoke
turn verified evidence lookup, official-source web search, and evidence saving
with the bridge enabled; shell execution remains disabled.

Research disables automatic skills instructions and host skill discovery,
generic collaboration-mode instructions, image generation, and the sleep tool.
`agents.enabled=false` removes hosted collaboration tools; the deprecated
`features.multi_agent=false` flag alone did not. Authenticated CLI 0.172.0 replays
verified their absence in the recorded model-visible context, not just config.
Some runtime helpers and the code-mode bridge remain in the supplied tool list.
The eight Build artifact/evidence tool definitions stay stable so switching to
Implement works without rebuilding or forking the conversation.

New threads receive dialogue and evidence policy in their native developer
instructions. On later turns, Build checks the recorded active developer context
and sends only missing or changed policy fragments. This also supports older
threads whose native resume overrides are accepted but not reflected in the next
model request. The check reads native replacement history after compaction; it
never edits history, implements compaction, or changes context limits. The worker
retains the context entries introduced in its live runtime so Codex can deduplicate
and preserve them itself. No additional inference call is used for this check.
The advisor still clarifies underspecified ideas, researches existing solutions,
keeps ordinary replies brief, and preserves evidence and citation requirements.

Web search uses low context size. Guidance requests short, focused results,
deduplicated sources, and targeted page sections with a 4000-token web-only exec
output budget. Truncated evidence must be retrieved before citation; arbitrary
string slicing is prohibited. This is runtime configuration and agent guidance,
not a custom web proxy or a guarantee that every result stays under that budget.
Evidence/artifact output bounds, verbatim passages, and source URLs are unchanged.

Research mode can read bounded pages of research artifacts and relevant project
text files. Implement mode additionally creates boards, splices Document blocks,
and edits supported Canvas shapes, labels, and connectors through Build tools.
It cannot edit project source code. Mutations require the revision returned by a
read; newer edits in the current window reject stale changes. This is not a
cross-window file transaction. Save failures are returned to the agent explicitly.
The editors display tool changes without remounting the conversation.

Each follow-up sends the latest input and current mode to the same native thread.
Codex maintains earlier messages and tool results, and performs context compaction
at its configured/model-dependent threshold. Build does not resend its rendered
transcript, truncate history after ten messages, or inject other agents' chats.
Resuming uses the saved thread; starting a new chat creates a separate thread.
Prior context still contributes to model input usage even when it is not resent
by Build. Artifact contents enter context only when read, with bounded results.

Both research modes can find and save concise source-backed evidence notes in
`.oneminute/research/evidence/<query-hash>.json`, shared across the project's
research conversations. Notes include original source URLs, supported findings,
limitations, an optional verbatim supporting passage, and a server-generated storage timestamp. Lookups use keyword overlap
and exact normalized queries (case/whitespace insensitive), returning at most
three notes and 24 KB. Equivalent normalized queries replace their previous note;
different queries save independently with atomic replacement. Each note is capped
at 16 KB, with up to 1000 entries. No embeddings or extra inference call is used.

Per-turn instructions require reuse of relevant current evidence already in
context, a cache lookup before new searches, and saving useful retrieved findings.
Gaps, stale/time-sensitive claims, conflicting evidence, changed requirements,
and explicit verification requests can trigger new searches. A saved timestamp
is not independent proof of correctness or freshness. This is agent-directed
reuse, not an interception or hard deduplication of Codex's hosted web tool.
New chats receive the evidence tools; this runtime fixes dynamic tools when a
thread starts, so pre-existing chats retain their original tool list and reuse
their own search history. Start a new chat to enable the shared evidence tools.
Shared evidence notes remain separate from individual conversation deletion.

Research chat displays individual tool activities, including web searches,
source reads, saved-evidence lookups, artifact operations, and failures. A separate
UI footer lists HTTP(S) sources supplied by successful web/evidence tool results;
saved evidence is labelled separately. Links merely written in the assistant's
answer do not establish provenance. When no source links are available, the footer
is hidden entirely. Tool retrieval itself is not
independent verification that every claim in an answer follows from those sources.
For custom tool executions omitted by Codex's thread-item API, Build supplements
the UI from the native conversation records. Those events can arrive after
the provider persists them; no reasoning records or tool code are displayed.

Research and Design answers are long, so finished rows must not be drawn again while
a new answer streams. `AgentMessages` gives its memoized rows fixed callbacks
(`useStableCallback`) and unchanged evidence objects, and the session shows streamed
words together about 12 times a second. A finished Design response is skipped unless
its items change or it holds a design question. A new prop that changes on every
update brings back the parsing of every earlier answer for each word.

Research citations (inline links and source footers) open new tabs in Build's
existing browser. Successful evidence saves return the original URL and a short
verbatim `passage`; that pair survives conversation archives and shared evidence
lookups. Older sources without passages open normally without a notice.

[Native Text Fragments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments)
were investigated first. Their case-insensitive first-match behavior and lack of
a match-result API cannot meet the exact-match/failure-notification requirement.
Build instead validates a unique visible DOM range, with whitespace normalization
only, then uses CSS Custom Highlights or native text selection. No fuzzy matching,
summary matching, or unverified URL text directives are used. The bounded scan
supports inline markup within a block; missing, duplicate, inaccessible, oversized,
or cross-block passages open without highlighting and show a browser notice.
Late-rendered text is retried briefly; navigation/closed tabs discard stale results.
A page mutation that changes the highlighted text removes its highlight.

Research conversations are also archived in the project at
`.oneminute/research/<conversation-id>.json`. Each versioned JSON file contains
conversation metadata and the native conversation records needed to reconstruct
messages, tool results, and runtime context. Existing native research history is
imported when the history list opens; coding sessions are excluded. Canvas and
Document board files retain their existing storage layout.

While a turn runs, the native UI transport looks for new persisted records every
second and after item completion. It reads only what was appended, never the whole
conversation again, and an idle chat is not checked at all. The project copy is
written when a chat opens, at most once a minute during a turn, and when the turn
ends. While detached, the background worker does the same after completion
notifications, allowing native writes to flush.
Both use the existing atomic replacement and file synchronization. Save failures
appear in chat and leave the last valid copy intact. Files are limited to 100 MB;
oversized histories report a backup failure. The archive captures records the
provider has persisted, so tokens still streaming or buffered during an abrupt
process/power failure may not be included. Project-local copies need their own
backup if the project folder itself is lost.

Research history is listed from these project copies. If native history is
missing, Build reconstructs a rollout in its private Codex store and resumes the
same conversation ID. Explicit conversation deletion removes the archive and leaves a
small deletion marker to prevent later reimport from stale native history.

Custom tools use the experimental app-server dynamic-tools protocol, validated
against Codex CLI 0.172.0.

### Browser

The Browser tab uses the engine of the system: WebKit on macOS and Linux, WebView2 on
Windows. Tabs of the user share one profile that is kept after Build quits
(`browser_profile.rs`). It is separate from the storage of Build's own interface.
**Settings > Privacy & Data > Clear website data** signs out everywhere. macOS 13 cannot
keep a separate profile, so its tabs stay private.

- **Agent previews never use that profile.** Their tab IDs start with `preview-`, and each
  has a private storage, no pop-ups, no downloads and no device access. An end-to-end test
  fails if an agent's request carries a cookie of the user.
- **Identity.** On macOS, a web view does not name its browser, and Google then answers
  with a reduced page and old results. Build sends what the installed Safari sends.
  Claiming an old Safari version brings the reduced page back.
- **Tabs opened by websites** (`browser_opened.rs`) stay connected to their opener, because
  sign-in windows report back through `window.opener` and close themselves.
- **Injected helpers.** The dialog and opener plugins add scripts to every page that replace
  `confirm()` and capture links to new tabs. `browser_guard.js` keeps them out of websites.
  The boundary plugin that adds it must stay registered before those plugins.
- **Downloads** go to the Downloads folder without replacing files. macOS gets the
  quarantine mark, so Gatekeeper checks downloaded programs.
- **Camera and microphone** are decided by the user for each website, in the system's prompt.

## Validation

```sh
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```

A real OAuth round trip and OS-keychain save/restore require a manual sign-in
with a ChatGPT account in the desktop app.

## Licenses and notices

Build is under the [MIT License](LICENSE). Its name and logo are [reserved](TRADEMARKS.md).

`pnpm build` runs `pnpm licenses:prepare`, which writes the license of every bundled package
to `src-tauri/agents/THIRD-PARTY-NOTICE.md` for the system you build on. The file ships in the
installer. The command stops if a package has a license that is not approved in
[`scripts/licenses/prepare.mjs`](scripts/licenses/prepare.mjs). Canvas fonts are listed by hand
in `scripts/licenses/FONTS.txt`, so check it when you update Excalidraw.

Never commit fonts, icons or other files that do not allow redistribution. The website's
wordmark is an outline (`landing/public/brand-name.svg`) because its font does not allow it.

## Local project actions

- **⌘O** (Ctrl+O on other platforms): pick and select an existing project folder.
- **⌘N**: enter a project name, choose a parent folder, and create an empty project folder.
- **⌘⇧G**: enter an HTTPS or SSH Git URL, choose a parent folder, and clone the repository.

The same actions are available on the home cards. After you grant access, Build
opens the project in the workspace. Escape dismisses an idle dialog.

Git must be installed on PATH for cloning. Private repositories use existing Git
credential-helper or SSH-agent access; the app does not collect Git passwords.
Interactive Git prompts are disabled, and SSH requires an already trusted host.
Existing folders are never overwritten. Clone attempts time out after five
minutes; nonempty partial clones are preserved if a clone fails.

## GitHub language statistics

[`.gitattributes`](.gitattributes) sets `linguist-detectable=false` for the desktop
frontend (`src/`) and website (`landing/`) so GitHub lists Rust as the primary
language. The language breakdown excludes both directories. This setting leaves
TypeScript classification, builds, and runtime behavior unchanged.
