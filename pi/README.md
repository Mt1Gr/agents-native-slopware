# Pi extensions, prompts, and skills

Install fifteen Pi extensions, two prompt templates, and eight skills directly from GitHub, or [enable just one extension](#enable-just-one-extension). No manual clone or npm install is needed.

Use `$reporting-issues` or `/skill:reporting-issues` in Pi to prepare a report and any relevant redacted logs. Review, attach, and send them yourself. If Pi won't start, describe what you tried, what happened, and what you expected. Leave out secrets and private code.

## Prerequisites

You need **Pi 1.10+**, **Node.js 22.19+**, and **Git** for the GitHub install.

For the features you use:

- `tmux` for subagents
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) on your `PATH`, signed in with `claude auth login`, only if you want to use a Claude Pro or Max subscription
- [mise](https://mise.jdx.dev/) for project tools and tasks, [uv](https://docs.astral.sh/uv/) for Python
- GitHub CLI (`gh`) for the GitHub skill
- A terminal that supports OSC 777 for desktop notifications

## Install

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

All extensions, prompts, and skills start enabled. Run `pi config` to disable any you don't want, then run `/reload` in an open Pi session.

**Upgrading:** If your settings include or exclude specific paths, replace `pi/extensions/project-path/index.ts` with `pi/extensions/ui-prompt/index.ts` and `pi/extensions/tool-preview/index.ts` with `pi/extensions/ui-transcript/index.ts`. Preserve any exclusion prefixes. Old exclusions no longer match. Full installs need no changes.

Disable `ui-prompt` and `ui-transcript` independently to keep Pi’s native editor or transcript. Side and Subagents work with either or both disabled. See the [opt-in UI benchmark](bench/README.md) for Node and standalone Pi measurements.

Intercom connects local Pi sessions. Incoming messages can start a model turn by default. If you already installed `npm:pi-intercom`, disable one copy in `pi config` before reloading.

UI Transcript replaces `pi-codemode-compact`. If you installed Compact separately, run `pi remove npm:pi-codemode-compact` before reloading. Enable only one Code Mode preview renderer at a time.

**Reply previews may appear on your lock screen.** Disable Notify to keep them private.

### Enable just one extension

To load only Pi Web from the first launch, add this entry to the `packages` array in `~/.pi/agent/settings.json` **instead of** running `pi install`. If you already installed the bundle, replace its source string with this object. Leave other packages in place.

```json
{
  "source": "git:github.com/Mt1Gr/agents-native-slopware",
  "extensions": ["pi/extensions/web/index.ts"],
  "prompts": [],
  "skills": []
}
```

Start Pi or run `/reload`. Pi downloads the whole repository but loads only the selected extension. For another extension, replace `web` with `auto-rename`, `background`, `claude-code`, `intercom`, `notify`, `ui-prompt`, `schedule`, `side`, `skill-picker`, `subagents`, `thinking-arrows`, `thread-picker`, or `ui-transcript`.

For Browser with its companion skill, replace `web` with `browser` and set `"skills": ["skills/browsing-web/SKILL.md"]`.

For Intercom with its companion skill, replace `web` with `intercom` and set `"skills": ["node_modules/pi-intercom/skills/pi-intercom/SKILL.md"]`.

### Update or remove

If you enabled Schedule or Background, [stop the shared service before updating or uninstall it before removing the package](docs/schedule/README.md#update-or-remove).

| Action | Command |
| --- | --- |
| Update this package | `pi update git:github.com/Mt1Gr/agents-native-slopware` |
| Remove this package | `pi remove git:github.com/Mt1Gr/agents-native-slopware` |

Run `/reload` in any open Pi session afterward.

<details>
<summary>Switching from the old packages?</summary>

Before installing, use `pi remove` to remove the old `pi/workflows` and `pi/web` entries.

</details>

<details>
<summary>Install from a local checkout instead</summary>

From the repository root, run:

```sh
npm ci --ignore-scripts
pi install "$PWD"
```

Run `/reload` in Pi to pick up edits. To try one extension without installing the package, replace the `pi install` command with `pi -e ./pi/extensions/subagents/index.ts`.

</details>

## Extensions

| Extension | What it does |
| --- | --- |
| Auto Rename | Name a saved interactive session from the first prompt while Pi works. Existing names stay put. Run `/auto-rename` to replace the name using the current conversation. Each title uses one extra request to the selected model. |
| UI Transcript | Consecutive calls of the same kind share a branch, including Browser and other extension tools. MCP calls group by server. In fullscreen, click a branch to list its calls, then click a call for Pi’s original output. Repeated plain-text messages, rendered session entries and self-framed tools group separately by type. Click once to open the whole group. Single messages, interactive controls and recognized warnings stay visible. Intercom keeps its own previews. Each Code Mode script expands as one call and shows only output the script emitted or returned. Ctrl+O toggles all output and Ctrl+T shows or hides reasoning. Disable and `/reload` to return to Pi’s normal view. |
| [Subagents](docs/subagents/README.md) | Run up to four agents that share your files and permissions. Use `/tasks` to inspect, steer, or resume them. |
| [Side chat](#side-chat) | Ask a quick question with `/side` while main keeps working. Pin completed exchanges to your next message with Alt+A. |
| Thread Picker | Type `@@` to see threads active in the last 24 hours, with open terminals (●) before saved sessions (○). The filled dot turns green while Pi is working, even with the preview hidden. On Mondays, the list goes back to the start of Friday in local time. Scroll past the last result to load older threads, or search all history by title, project, branch, or session ID. The preview starts hidden. Press F2 or click its label in fullscreen to see the latest question and reply as Pi writes. At 120 columns or more, the preview appears beside the list and Pi remembers your choice for the session. On narrower terminals, F2 switches between list and preview. Use ↑ ↓ to select, Tab or Enter to insert `@pi:<id>`, or Esc to return to your draft. On submit, Pi attaches the session ID, live status and available transcript path, never the preview text. Mentions don’t message the other session or require Intercom. |
| [Intercom](https://github.com/nicobailon/pi-intercom) | Incoming messages show the sender. With UI Transcript, long sender names wrap under the label. Click a message in fullscreen to read it, or press Ctrl+O to expand all output. Press Alt+M or run `/intercom` to message another local Pi session. Agents can use the `intercom` tool with a live `childId` from `task_status`. |
| [Claude Code](https://github.com/earendil-works/pi-claude-code) | Run `/claude-code-status` to check your login, then select a model under **Claude Code Subscription (Experimental)**. Claude Code handles model requests while Pi runs the tools. |
| [Schedule](docs/schedule/README.md) | Schedule a reminder in a saved session with `/schedules setup`. Enable both extensions to schedule independent agents. |
| [Background](docs/schedule/README.md#delegate-independent-work) | Run independent Pi Durable agents with `/background setup`. Supervise from any Pi session with `/background`. |
| [Pi Web](docs/web/README.md) | Search with `web_search` and read pages with `web_fetch`. Check providers with `/web`. |
| [Browser](docs/browser/README.md) | Interact with a site in headless Chromium. Say “show me” to take over or “let me watch you work” to follow along. |
| UI Prompt | Reserves three typing rows in fullscreen Pi and Omarchy. Click the project or branch to toggle the working directory. Long paths wrap below the prompt. Integrates Side pins and task status when present. |
| Skill Picker | Type `$` to browse loaded skills. Keeps skills out of `/` suggestions without changing Pi settings. |
| Thinking Arrows | Change thinking effort with Shift+↑ or Shift+↓. Save the default with Ctrl+S. |
| Notify | Show up to 200 characters of the final reply in a desktop notification unless terminal status takes over. |

### Follow-ups

While Pi works, **Alt+Enter** queues a follow-up. UI Prompt runs them in order, one per response, without changing your saved settings. **Enter** still steers the current turn.

Press **Alt+Up** (or your `app.message.dequeue` shortcut) to choose a follow-up, or open it directly if there's only one. The editor opens above your draft. Use **Page Up** and **Page Down** to move through a long message. **Enter** saves it in place, **Esc** cancels, and clearing the text and pressing **Enter** removes it. Steering still runs while you edit.

Individual editing works with Pi’s built-in footer and with Omarchy in fullscreen. Look for **to edit a follow-up** below the queue. If the hint says **to edit all queued messages**, Pi will put the whole queue into one draft. This happens when only steering messages are queued or UI Prompt’s queue editor is inactive.

### Side chat

Run `/side` to open or resume the drawer in the right third of the terminal. `/side Why add jitter?` starts a new tab and asks immediately. The live header shows main’s current tool and its latest output line. Each Side model request sees main’s current conversation and recent tool output, even before a Bash script finishes. Pending steering and follow-up messages stay in main’s queue.

Each tab keeps the model and thinking level it opened with. Side runs enabled Pi tools and tool hooks in a separate in-memory session. Tasks, Background and Schedule require a saved or interactive session, so use them in main. **Both sessions share the working directory.** Side can run commands and edit files that main is using. Only pinned questions and answers go into main’s conversation. Inside the drawer, paste text or code and press Enter. Slash commands and mentions are literal text.

Click a tab or **+** in fullscreen, or press **Alt+T** for the chat list, New, Close and contextual Stop or Retry. Scroll with the wheel or Alt+U / Alt+I. **Esc** hides the drawer without cancelling. Tabs and drafts live in memory and clear on branch navigation, session switch, reload or exit. If another extension registers `/side`, disable one in `pi config`.

**Alt+A** pins this tab’s new completed questions and answers to your next main message. Pins appear above the editor by default. UI Prompt places them before your draft as links like `[side:1]`. In fullscreen, click a link to reopen that chat without changing your draft, or use `/side`. Press **Alt+A** again in that tab to unpin it. Nothing is sent when main goes idle. Later replies stay private until you pin them.

Send your message as usual. While main is working, **Enter** steers and **Alt+Enter** queues a follow-up. Skill prompts (`$github` or `/skill:github`) carry pins too. Other slash commands leave them in place. Skill Picker and Thread Picker ignore mentions inside the reference.

If another extension switches to an editor that can’t safely send pinned context, Side unpins all chats and warns you. The chats remain available in `/side`.

If Pi rejects your message before delivery, you can pin the exchange again. During compaction, pinned messages stay in the editor. Wait for compaction to finish, then send or change your pins. If the message won’t fit, run `/compact` in main and retry. Pi can still recall `/side <question>` in editor history.

## Terminal status and notifications

When Pi runs directly in Herdr Core (`HC_TERMINAL_ID`) or Rex (`REX_BLOCK`), Subagents sends a separate [OSC 7501](https://superlogical.com/rex/docs/build/program-status) record for each task. Pi still reports the parent session. Notify skips OSC 777 reply previews to avoid duplicate alerts. The terminal decides whether to show a notification.

Other terminals, including nested tmux and screen sessions, keep the OSC 777 fallback. Start Pi with `PI_PROGRAM_STATUS=1` to force status reporting, or `PI_PROGRAM_STATUS=0` to disable it. A multiplexer can still filter these sequences.

To control only the reply previews, use `PI_NOTIFY=always pi` to keep them alongside status reports or `PI_NOTIFY=never pi` to turn them off. Detached children never send previews.

## Prompt templates

- Run [`/proof`](prompts/proof.md) after a change to ask for evidence that it works.
- Run [`/fix-cr-findings`](prompts/fix-cr-findings.md) after a code review to fix and verify confirmed issues users can encounter.

## Skills

In Pi’s interactive editor, type `$gh` and press Tab or Enter to insert `$github`. Try `$github check CI` or `check CI with $github`. Use one distinct skill per prompt. To write a literal name, escape it (`\$github`) or put it in backticks.

Pi still chooses skills from ordinary requests. You can also type `/skill:github` in full, even with Skill Picker disabled.

Pi includes the [shared skills](../README.md#shared-skills): `$browsing-web`, `$commit`, `$github`, `$mise`, `$reporting-issues`, `$review`, and `$uv`.

In Pi, [`$review`](../skills/review/SKILL.md) uses [Subagents](docs/subagents/README.md) to start one reviewer by default. If the parent splits the review by domain, each reviewer starts with fresh context. Enable the extension and use a persistent Pi session with tmux available. Try `$review uncommitted`, `$review branch main`, `$review commit HEAD`, `$review pr 123`, or `$review folder pi/extensions`. With Skill Picker disabled, use `/skill:review`.

`$pi-intercom` guides the agent through messaging other Pi sessions, answering pending questions, and handing off work. It ships with `pi-intercom`. For this bundle’s Subagents extension, target the live `childId` from `task_status`.

The skills guide the agent. Pi no longer redirects Python commands or blocks pip and Poetry.

## Development

Run `npm test` from `pi/` for Pi's offline tests. See [Subagents tests](test/subagents/README.md) for optional checks and [Web development](docs/web/README.md#development) for type checks and live requests.

The [Pi CI workflow](../.github/workflows/pi.yml) runs installation and terminal tests together on both Node and the matching Linux x64 binary. The Node job also runs the shared unit tests. When upgrading Pi, update the archive SHA-256 in the workflow.

Markdown-only changes skip CI, including edits to `SKILL.md`. The `select` job compares the whole push or PR and lists the selected tests in the run summary. An extension change runs its own tests, affected integrations and the Git installation test on both runtimes. Web TypeScript test edits alone run only web checks (tests, type checking and dependency audit). Node-only tests skip the compiled runner.

When adding an extension or cross-extension dependency, update [the selection rules](test/selection.mjs). Shared helpers, unknown inputs, missing Git history, nightly runs and manual runs select the full suite. To replay a selection locally, pass the JSON array of test names from the `files` output as `PI_TEST_FILES` to `node pi/test/ci.mjs`.

On pull requests and pushes to `main`, the Pi suite runs the three-minute stall scenario with a 3× clock. The 60-second wait and heartbeat checks still use real time. Nightly (02:17 UTC) and manual runs use real time throughout.

To reproduce the standalone suite from the repository root, put the extracted directory containing `pi` first on `PATH` and run `PI_RUNTIME=compiled PI_TASK_LONG=fast node pi/test/ci.mjs`. Use `PI_TASK_LONG=1` for the nightly suite. Both include the Git installation test. `npm test` puts the workspace's Node CLI first instead.

Run `npm run test:install` to test the GitHub install command against the local Git HEAD in a temporary Pi profile. This may need npm registry access. Uncommitted edits are excluded.

Run `BROWSER_LIVE=1 npm run test:install` to also download Chromium, exercise the dashboard handoff from Pi and the standalone skill, and check profile isolation and dummy credential fills.

### Amp orbs

Amp runs `.agents/setup` for fresh orbs to install the locked npm dependencies
and tmux if missing. It puts the workspace's `pi` on `PATH` and registers this
checkout as a Pi package for the orb user. Start `pi` and use `/reload` after
editing extensions, prompts, or skills.

Run `pi --no-session` for a fresh conversation without saving its history.
It still shares settings and workspace files. Use regular `pi` to debug
subagents because they require a persistent parent session. Setup leaves
authentication to you. For scripted scenarios without a model account, run
`npm test` or see the [subagent tests](test/subagents/README.md).

Amp snapshots the prepared environment. New orbs using a matching snapshot skip
setup and reuse the installed dependencies. When a snapshot is stale, Amp updates
the checkout and reruns setup; npm reuses its download cache. Waking a paused orb
does not reinstall dependencies, so no `.agents/resume` script is needed.
