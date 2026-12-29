# Contributing to Build

Thanks for helping. Build is maintained by a small team, so clear bug reports and small, focused pull requests are the quickest to review and merge.

- [Ways to help](#ways-to-help)
- [Before you write code](#before-you-write-code)
- [Set up the project](#set-up-the-project)
- [Where things are](#where-things-are)
- [Make a change](#make-a-change)
- [Check your work](#check-your-work)
- [Open a pull request](#open-a-pull-request)
- [License of your contributions](#license-of-your-contributions)
- [Share a skill](#share-a-skill)
- [Report a security problem](#report-a-security-problem)

## Ways to help

- **Report a bug.** Click the bug icon at the top of the Build window. It opens a GitHub issue with your version and platform filled in, and leaves out project names, paths, and chats. Add the steps that lead to the problem. You can also [open an issue](https://github.com/OneMinute-Stack/Build/issues/new) yourself.
- **Confirm a bug.** Try an open issue on your system and comment with your platform, your version, and what you saw.
- **Fix a bug.** Small fixes don't need an issue first.
- **Suggest a feature.** Open an issue that describes the problem you want solved.
- **Improve the docs.** Fix anything that is wrong, missing, or hard to follow.

## Before you write code

Search the [issues](https://github.com/OneMinute-Stack/Build/issues) and [pull requests](https://github.com/OneMinute-Stack/Build/pulls) first. Someone may already be working on it.

Open an issue and wait for a reply before you start on:

- a new feature, or a change to how an existing one behaves
- a redesign of the interface
- support for another agent or platform
- a new dependency
- a refactor across several parts of the app

This saves you from building something we can't merge.

## Set up the project

You need:

- [Node.js](https://nodejs.org) 24.12 or newer
- [pnpm](https://pnpm.io/installation) 10
- [Rust](https://rustup.rs), stable
- the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system
- Git

On Ubuntu or Debian, these are the system packages our Linux builds use:

```sh
sudo apt-get install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libdbus-1-dev patchelf xdg-utils
```

Fork the repository, then:

```sh
git clone https://github.com/<your-username>/Build.git
cd Build
pnpm install
pnpm tauri dev
```

The first start takes a while. It downloads the tools Build ships with and compiles the Rust backend.

Good to know:

- `pnpm dev` alone opens the interface in a browser. Sign-in and everything else that needs the desktop app won't work there.
- A development run has its own settings and chat history. It shares connected accounts with a Build you have installed, so disconnecting an account in one disconnects it in the other.
- Dictation needs extra setup. See [voice dictation](./DEVELOPMENT.md#voice-dictation), and [Development](./DEVELOPMENT.md#development) for signing on a Mac. Everything else works without it.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/components`, `src/pages` | The React interface |
| `src/hooks` | Custom hooks |
| `src/services` | Logic without interface: chat, research, designs, settings |
| `src-tauri/src` | The Rust backend: files, Git, terminals, agents, browser, storage |
| `src-tauri/devices` | Emulators, simulators, and connected phones |
| `scripts/agents` | The bridges to Claude Code and Codex |
| `backend` | The Cloudflare Worker for dictation, analytics and crash reports |
| `landing` | The website |
| `e2e` | End-to-end tests |

[DEVELOPMENT.md](./DEVELOPMENT.md) explains agent connections, voice, analytics, signing, and releases in depth.

## Make a change

- Solve one problem. Leave unrelated files and formatting alone.
- Reuse the components, hooks, and design tokens that exist. Don't hardcode colors, spacing, or type sizes.
- Keep logic in `src/services` or `src/hooks`, not in components.
- Make it work on macOS, Windows, and Linux. Paths, shortcuts, and shells differ between them.
- Watch speed and memory. Build stays open all day.
- Write interface text in plain words. Say what happened and what to do next, and leave out the names of internal libraries.
- If you add a native command, list it in `src-tauri/build.rs` and `src-tauri/capabilities/default.json` too. The app refuses it otherwise.

[AGENTS.md](./AGENTS.md) has the same rules for coding agents. You are welcome to use one, in Build or anywhere else. Read and test what it wrote before you send it, because you answer for the change in review.

## Check your work

```sh
pnpm build                                          # types and interface
cargo check --manifest-path src-tauri/Cargo.toml    # Rust
pnpm e2e                                            # builds a test copy and uses it like a person would
```

The end-to-end tests run a separate copy of Build with scripted agents. They need no account and can't reach your projects or an installed Build. While you work, run only the part you changed:

```sh
pnpm e2e:run chat git    # specs whose name contains these words, with the last test build
```

Every new feature needs a step in `e2e/specs`. For a bug fix, add one if a test could have caught the bug. [e2e/README.md](./e2e/README.md) shows how to write them.

If a check can't run on your computer, say so in the pull request.

## Open a pull request

Create a branch in your fork and open the pull request against `master`. Write the title as a plain sentence that says what changes, such as "Keep unsaved text when a project is reopened".

In the description, include:

1. **The problem**, with a link to the issue if there is one.
2. **The change**, and why you solved it this way.
3. **How you checked it**: what you did, on which system, and what you saw.
4. **Before and after screenshots** if the interface changes, or a short recording if something moves.

GitHub runs the end-to-end tests on macOS, Windows, and Linux. **Production gate** has to pass before we merge. If it fails, the run includes a report with screenshots and logs.

We may ask for changes, or close a pull request that doesn't fit where Build is going. If that happens, we'll tell you why.

## License of your contributions

Build is licensed under the [MIT License](./LICENSE). By opening a pull request, you agree that your contribution is released under the same license and confirm that you have the right to submit it. Our name and logo are [not part of it](./TRADEMARKS.md).

If you add code, a font, an icon, or a package made by someone else, name the source and its license in the pull request. `pnpm licenses:prepare` stops if a package has a license we haven't approved.

## Share a skill

Skills are Markdown files with instructions that people reuse by typing `@Skills` in chat. The ones in [`.oneminute/skills`](./.oneminute/skills) are added to every Build user's projects, so we choose them carefully.

- Open an issue first and describe the task the skill helps with.
- Use one `.md` file per skill, under 256 KB, with a name that says what it does.
- Keep it useful in any project. Leave out private details and anything tied to one company.
- Don't add other `.md` files to that folder. Build would send them to users as skills.

## Report a security problem

Please don't open a public issue. Use **Report a vulnerability** on the repository's [Security page](https://github.com/OneMinute-Stack/Build/security), so we can fix it before others learn about it. Include the version, your system, and the steps to reproduce it.

Never put keys, tokens, or private project files in an issue, a pull request, or a test.
