# End-to-end tests

These tests use Build the way a person does. Each one starts a real copy of the
app: native window, Rust, database, files, Git, terminals and agent processes.
They run on macOS, Windows and Linux, and nothing reaches production without them.

```sh
pnpm e2e              # build the test copy, then run everything
pnpm e2e:run          # run everything with the last build
pnpm e2e:run chat git # only the specs whose name contains these words
```

Run `pnpm e2e` after changing the app. `pnpm e2e:run` is enough after changing a test.
On a Mac, the test windows stay behind your own and never take the keyboard, so you
can keep working. On Linux without a screen, use `xvfb-run -a dbus-run-session -- pnpm e2e`. With
`pulseaudio` installed, the voice journey records from a real, virtual microphone.

## The gate

- A desktop version increase on `master` starts the Windows and Linux
  release tests in parallel. For test-only runs, prefix the last commit
  subject with `[ci]` for Windows and Linux or `[ci linux]`, `[ci windows]` or
  `[ci macos]` for one. **End-to-end tests** can also run manually.
- Each [requested release](../DEVELOPMENT.md#signed-desktop-updates) must
  pass its own **Production gate**. On `ci/linux-x86_64`, `[ci linux]` also
  builds unsigned preview packages. `pnpm release:desktop` and
  `pnpm release:macos` run the suite first and stop if anything fails.
- **A new feature needs a test.** Every native command that a passing journey uses
  is recorded. If a command in `src-tauri/src/lib.rs` is never used, the full run
  fails and names it. The few exceptions are in `lib/coverage.mjs`, each with a reason.
- New commands must also be listed in `src-tauri/build.rs` and
  `src-tauri/capabilities/default.json`. Otherwise the app refuses them.
- A journey also fails if the interface reports an error, the app panics, an agent
  receives a request it does not know, or Build contacts an unexpected address.
  On Windows it also fails if an agent opens a console window.

The gate cannot see a new feature that uses no new native command, such as a
button that only changes the interface. Add a step for those as well.

## What is real

| Real | Played by the test |
| --- | --- |
| The app, its interface and its database | The models: scripted Codex and Claude programs (`agents/`) |
| Files, Git, terminals, the built-in browser | Build's backend and public skills (`lib/services.mjs`) |
| The agent connections, permissions and tools | Native dialogs, the clipboard and links that leave the app |

Every journey has its own app identity, home folder and accounts, all deleted
afterwards. It cannot reach your projects, your agents or an installed Build.
Requests that the app and its helpers send to other addresses are refused and
recorded. Only pictures that a page loads by itself still use the network on
macOS and Windows, such as the icons of the browser's shortcuts.

`pnpm e2e:run --live` is the exception. It downloads the real Codex and Claude
Code (about 350 MB) and starts their real sign-ins, without an account. It also sends
a first message through the real Claude Code, answered by a stand-in for the model. The Windows checks on GitHub run it after the other journeys.

Not covered: a completed sign-in with a real account, real phones and simulators,
paid 3D generation, the quality of a model's answers, and the installers (Linux packages have `scripts/smoke-linux.sh`).

## Writing a test

A spec in `specs/` contains journeys. A journey is one running copy of Build, and
its steps build on each other.

```js
journey('Notes', { files: { 'a.txt': 'hello\n' } }, step => {
  step('saves an edit', async ({ app, main, project }) => {
    await openFile(app, 'a.txt');
    await replaceText(app, 'goodbye');
    await main.press('s', mod);
    await main.until(() => project.read('a.txt') === 'goodbye', 'the saved file');
  });
});
```

- Find controls by role and name, as a screen reader does. Actions wait until the
  control is visible, enabled and not covered. Never add fixed waits.
- Check the result where it matters: the file, the repository, or what the agent received.
- `agents.script([{ when: 'Fix it', steps: [{ edit: 'a.txt', to: 'fixed\n' }, { say: 'Done.' }] }])`
  decides what an agent does. All steps are listed in `agents/play.mjs`.
- `app.answer('confirm', true)` answers a native dialog.
- `installed: []` starts without Codex and Claude Code, so Connect downloads the scripted ones.
  `app.services.state.download` pauses, cuts or refuses that download, and `agents.running('codex')`
  lists what still runs.
- Options for `journey` are described in `lib/journey.mjs`.

When a step fails, `e2e/report/` has a screenshot, the page outline, the app log
and everything the agents received. On GitHub, download it from the failed run.
The page of the run also shows the reason for each failure.

The test bridge (`src-tauri/src/e2e.rs`) exists only with the `e2e` Cargo feature.
A release build with that feature does not compile.
