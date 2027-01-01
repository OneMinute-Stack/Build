<p align="center">
  <a href="https://oneminute.build">
    <img src="./src-tauri/icons/128x128@2x.png" width="88" height="88" alt="OneMinute Build logo" />
  </a>
</p>

<h1 align="center">OneMinute Build</h1>

<p align="center">
  One unified workspace for research, design, and code, built around your coding agents.
</p>

<p align="center">
  <a href="#install"><strong>Download</strong></a> ·
  <a href="https://oneminute.build">Website</a> ·
  <a href="./landing/public/build-intro.mp4">Demo</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://oneminute.build">
    <img
      src="./.github/readme/hero.webp"
      width="100%"
      alt="Build with a checkout page open in the editor. In the chat, Claude has implemented a design using the decision from a research board, and all tests pass."
    />
  </a>
</p>

Build is a fast, cross-platform desktop workspace built with Rust and TypeScript for macOS, Windows, and Linux, with the familiar experience of VS Code. Research a problem, design the screens, and let an agent write and test the code in the same window. When the agent needs something you already worked out, type @ and point to it.

It works with **Claude Code** and **Codex** through the accounts you already have. The next version adds support for any coding harness, including your own.

## What you get

- **Your accounts.** Sign in through Claude Code, Codex, or both. Build runs the official agents and uses the plan you already pay for.
- **Every model in one chat.** Switch between Claude and Codex in the middle of a conversation. The next model gets what was said and done so far.
- **Context you can point to.** Mention an earlier chat, a research board, a design, a browser tab, or a skill, and the agent receives it with your message.
- **A second pair of eyes.** Let one agent write the change and the other test it. The tester can't edit your files.
- **Research and design built in.** Keep notes, sources, canvases, and editable screens next to the code they lead to.
- **A real editor.** File tabs, project search, go to definition, formatting, terminals, Git, and shortcuts you can change.
- **You stay in control.** Approve commands once or for the whole project, and review what every response changed.

## Where it saves you time

| Instead of                                                | In Build                                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Explaining the project again in every new chat            | Mention `@Context` and the agent gets the earlier conversation, or a summary if it is long. |
| Copying notes and screenshots between apps                | Mention `@Research` or `@Designs`. The agent reads the board or the layers directly.        |
| Starting over because another model suits the task better | Pick the other model and keep going in the same chat.                                       |
| Testing every change yourself first                       | Choose **Claude → Codex** or **Codex → Claude**, and the second agent tests the change.     |
| Switching windows to try the result                       | Open the app in the built-in browser or on a phone. The agent can use the browser too.      |

## From an idea to a tested change

### Research

Ask Research AI to search the web or read a YouTube video's captions. It writes up the findings with links to the sources, and you can map out the decision on a canvas beside them. Mention a coding chat with `@Context` when your question is about work in progress.

<p align="center">
  <img
    src="./.github/readme/research.webp"
    width="100%"
    alt="A research board in Build with findings and a decision on the left and two checkout flows on a canvas on the right"
  />
</p>

### Design

Turn the decision into screens with Design AI, then adjust any layer yourself. Reuse components and brand variables, preview click and tap animations, and export to PNG, SVG, or PDF.

<p align="center">
  <img
    src="./.github/readme/design.webp"
    width="100%"
    alt="The design canvas in Build with three editable phone screens for a cart, a checkout, and an order confirmation"
  />
</p>

### Code

Type `@` in chat to add what you worked out, then describe the change. **Plan** works out an approach without touching your files. **Agent** makes the change. You can also drag in files, paste screenshots, or dictate the message.

| Mention     | What the agent gets                               |
| ----------- | ------------------------------------------------- |
| `@Context`  | An earlier coding chat from this project          |
| `@Research` | A board with its document and canvas              |
| `@Designs`  | A design's screens and layers                     |
| `@Browser`  | The title and address of an open tab              |
| `@Skills`   | Instructions you reuse, from `.oneminute/skills/` |

### Test and ship

Watch the agent try the result in the built-in browser. Check mobile layouts on an Android emulator or your own Android phone, and on a Mac also in iOS Simulator or on your iPhone. Then review the diff, commit, and push without leaving the window.

## Install

| Platform              | Download                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows (x64)         | [Installer](https://oneminute.build/download/OneMinute-Build-windows-x86_64.exe)                                                                                |
| Linux (x64)           | [AppImage](https://oneminute.build/download/OneMinute-Build-linux-x86_64.AppImage) or [.deb](https://oneminute.build/download/OneMinute-Build-linux-x86_64.deb) |
| macOS (Apple silicon) | `.dmg` from [Releases](https://github.com/OneMinute-Stack/Build/releases)                                                                                       |

Build checks for updates and installs them when you choose. You can also [run it from source](./CONTRIBUTING.md#set-up-the-project).

### First run

1. **Connect an agent.** Sign in through Claude Code or Codex in your browser. If the agent isn't on your computer yet, Build installs it. You can skip this and connect later in **Profile**.
2. **Open a project.** Choose a folder, create a project, or clone a Git repository.
3. **Ask for a change.** Open the chat, pick a model, and describe what you need.

Your provider sets the available models, limits, and charges. **Profile** shows your plan limits and the tokens each project used.

## Roadmap

- **Next version:** any coding harness, including ones you build yourself.
- **January 2027:** a mobile app to control Build on your computer from your phone.

## Privacy

- Projects stay on your computer. The provider of the agent you choose receives your messages and the files that agent reads.
- Research and designs are saved in the project's `.oneminute/` folder. Check it before you publish a repository.
- Dictation sends the recording through Build's server to OpenAI, which turns it into text. Build doesn't log audio or transcripts.
- Usage analytics include a random installation ID, operating system, Build version, the date analytics was enabled, and daily active time. They never include code, chats, or file names. Turn them off in **Settings → Privacy & Data**.
- Crash reports tell us when Build crashes, does not start, or cannot update. They include the type of error, its position in Build's own code, the Build version, your system, and a different random ID. They never include code, chats, or file names, and nothing is sent before Build has shown you the setting. See [what a report contains](./DEVELOPMENT.md#crash-reports).

## Documentation

- [Contributing](./CONTRIBUTING.md): set up the project and open a pull request
- [Developer guide](./DEVELOPMENT.md): signing, releases, voice, analytics, crash reports, and agent connections
- [Agent integration](./scripts/agents/README.md): how Build runs Claude Code and Codex
- [End-to-end tests](./e2e/README.md): how the app is tested on all three systems
- [Backend](./backend/README.md): the service behind dictation, analytics, and crash reports

## Contributing

Bug reports and focused fixes are welcome. For a new feature, open an issue first so we can agree on it before you build it. [CONTRIBUTING.md](./CONTRIBUTING.md) has the setup, the checks, and what we look for in a pull request.

## License

Build is open source under the [MIT License](./LICENSE). Copyright © 2026 OneMinute Stack Inc.

- **Name and logo.** They are not part of the MIT License. If you publish your own version, give it a different name and icon. See [TRADEMARKS.md](./TRADEMARKS.md).
- **Other people's work.** Bundled libraries, fonts, and tools keep their own licenses. Every installer includes the notices.
- **Claude Agent SDK.** The installers include it to run Claude. It isn't open source and stays under [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance). It isn't in this repository.
