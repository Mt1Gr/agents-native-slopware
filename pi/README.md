# Pi extensions, prompts, and skills

Install seventeen Pi extensions, three prompt templates, and nine skills directly from GitHub, or [enable just one extension](#enable-just-one-extension). No manual clone or npm install is needed.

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

**Upgrading:** If your settings include or exclude specific paths, update these filters and preserve any exclusion prefixes. Old exclusions no longer match. Full Pi TUI installs need no changes.

- `skills/browsing-web/SKILL.md` → `skills/testing-with-playwright/SKILL.md`
- `pi/extensions/project-path/index.ts` → `pi/extensions/ui-prompt/index.ts`
- `pi/extensions/tool-preview/index.ts` → `pi/extensions/ui-transcript/index.ts`

Disable `ui-prompt` and `ui-transcript` independently to keep Pi’s native editor or transcript. Side and Subagents work with either or both disabled. See the [opt-in UI benchmark](bench/README.md) for Node and standalone Pi measurements.

Intercom connects local Pi sessions. Incoming messages can start a model turn by default. If you already installed `npm:pi-intercom`, disable one copy in `pi config` before reloading.

The bundle uses the [local Intercom source](vendor/pi-intercom/README.md). Run `/intercom-inbox replies` to accept only replies, `/intercom-inbox open` to restore the default, or `/intercom-inbox` to check this session. Ordinary sends still steer a busy peer. Use `delivery: "follow-up"` or CLI `--follow-up` to wait until its current run ends.

For quieter sessions, set `"busyDelivery": "human-first"` in `~/.pi/agent/intercom/config.json` to prioritize your input over peer messages. `"inboundTrigger": "replies"` limits automatic turns to peer replies. It leaves inbox admission and native Subagents questions unchanged. For an informational `send`, use `noWake: true` to leave an idle recipient asleep. Busy recipients still follow their delivery settings.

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

For Browser with its companion skill, replace `web` with `browser` and set `"skills": ["skills/testing-with-playwright/SKILL.md"]`.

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
| Auto Rename | Pi names a saved interactive session from the first prompt. Ask “rename this thread accordingly” or give an exact title. The agent uses `rename_session` to replace the current name directly. First-prompt naming and `/auto-rename` each use one extra model request. |
| UI Transcript | Tool calls between messages share one `▸` summary. Failures stay visible in red, for example `▸ Read SKILL.md · ✗ Command failed`. In fullscreen, click `▸` to list the calls in order, then click a call to inspect its output. Click `▾` to fold the block again. Warnings, approvals and Intercom messages stay separate. Repeated plain-text messages, rendered session entries and self-framed tools group separately by type. Each Code Mode script expands as one call and shows only output the script emitted or returned. Ctrl+O toggles all output and Ctrl+T shows or hides reasoning. Disable and `/reload` to return to Pi’s normal view. |
| [Subagents](docs/subagents/README.md) | Run up to eight agents that share your files and permissions. Use `/tasks` to inspect, steer, or resume them. |
| [Side chat](#side-chat) | Ask a quick question with `/side` while main keeps working. Append answers to main or continue in a separate Pi session. |
| Thread Picker | Type `@@` to see threads active in the last 24 hours, with open terminals (●) before saved sessions (○). The filled dot turns green while Pi is working, even with the preview hidden. On Mondays, the list goes back to the start of Friday in local time. Scroll past the last result to load older threads, or search all history by title, project, branch, or session ID. The preview starts hidden. Press F2 or click its label in fullscreen to see the latest question and reply as Pi writes. At 120 columns or more, the preview appears beside the list and Pi remembers your choice for the session. On narrower terminals, F2 switches between list and preview. Use ↑ ↓ to select, Tab or Enter to insert `@pi:<id>`, or Esc to return to your draft. On submit, Pi attaches the session ID, live status and available transcript path, never the preview text. Mentions don’t message the other session or require Intercom. |
| [Intercom](https://github.com/nicobailon/pi-intercom) | Incoming messages show the sender. With UI Transcript, long sender names wrap under the label. Click a message in fullscreen to read it, or press Ctrl+O to expand all output. Press Alt+M or run `/intercom` to message another local Pi session. Agents can use the `intercom` tool with a live `childId` from `task_status`. |
| [Claude Code](https://github.com/earendil-works/pi-claude-code) | Run `/claude-code-status` to check your login, then select a model under **Claude Code Subscription (Experimental)**. Claude Code handles model requests while Pi runs the tools. |
| [Schedule](docs/schedule/README.md) | Schedule a reminder in a saved session with `/schedules setup`. Enable both extensions to schedule independent agents. |
| [Background](docs/schedule/README.md#delegate-independent-work) | Run independent Pi Durable agents with `/background setup`. Supervise from any Pi session with `/background`. |
| [Pi Web](docs/web/README.md) | Search with `web_search` and read pages with `web_fetch`. Check providers with `/web`. |
| [DuckDB](#duckdb) | Query local or remote data with SQL from Pi or Codemode. Reuse temporary tables across calls. |
| [Browser](docs/browser/README.md) | Test and debug web apps in a fresh headless Chromium session. |
| [Desktop](#desktop-control) | Work in existing desktop apps with your approval. |
| UI Prompt | Reserves three typing rows in fullscreen Pi and Omarchy. Click the project or branch to toggle the working directory. Long paths wrap below the prompt. Shows task status when present. |
| Skill Picker | Type `$` to browse skills and prompt templates. Keeps both out of `/` suggestions without changing Pi settings. |
| Thinking Arrows | Change thinking effort with Shift+↑ or Shift+↓. Save the default with Ctrl+S. |
| Notify | Show up to 200 characters of the final reply in a desktop notification unless terminal status takes over. |

### DuckDB

Ask Pi to “compare checkout errors by week across `logs/*.jsonl.gz`, counting each request once.” The bundle installs the native engine even if you disable this extension (about 95 MB on Linux x64). It loads on the first `duckdb` call. Local CSV, JSONL, gzip and Parquet queries work offline without a DuckDB CLI. Keep npm optional dependencies enabled. We tested Linux x64 with Node and standalone Pi.

**Treat `duckdb` like Bash.** It requires Bash enabled. Pi starts a Node.js worker in the project directory with Pi’s filesystem, network and credential access. It can write files, attach databases, load extensions and access S3. Bash-specific wrappers and approval hooks do not intercept SQL. Apply any tool policy to `duckdb` separately or disable it. Remote access can require network downloads and credentials. Use credential providers instead of putting secrets into SQL or the transcript.

Pass one SQL statement per call. For example, in Codemode:

```js
return await tools.duckdb({ query: `
  SELECT service, count(DISTINCT request_id) AS failures
  FROM 'logs/*.jsonl.gz' WHERE status >= 500
  GROUP BY service ORDER BY failures DESC LIMIT 20` })
```

The tool returns ordered `columns` (name and type), positional `rows` and `truncated`. BIGINT counts and DECIMAL values are strings. Results stop at 100 rows (`maxRows` up to 1,000) or 32 KiB. If `truncated` is true, narrow or aggregate the query. The default deadline is 60 seconds (`timeoutMs` overrides it). Queries run one at a time with four threads, a 1 GB DuckDB memory budget and up to 4 GB of temporary spill space by default.

The deadline includes time waiting for other queries. Cancelled or expired calls still in the queue never run. Pi asks DuckDB to interrupt active work first. If a query stays stuck for another 150 ms, Pi stops the worker and reports the loss of temporary tables. Check for partial writes before retrying. If an interrupted transaction remains open, run `ROLLBACK`.

Use `CREATE TEMP TABLE` to reuse a snapshot across calls. Reloading, switching sessions or quitting closes the in-memory database. Explicit exports and committed changes to attached files survive.

### Follow-ups

While Pi works, **Alt+Enter** queues a follow-up. UI Prompt runs them in order, one per response, without changing your saved settings. **Enter** still steers the current turn.

Press **Alt+Up** (or your `app.message.dequeue` shortcut) to choose a follow-up, or open it directly if there's only one. The editor opens above your draft. Use **Page Up** and **Page Down** to move through a long message. **Enter** saves it in place, **Esc** cancels, and clearing the text and pressing **Enter** removes it. Steering still runs while you edit.

Individual editing works with Pi’s built-in footer and with Omarchy in fullscreen. Look for **to edit a follow-up** below the queue. If the hint says **to edit all queued messages**, Pi will put the whole queue into one draft. This happens when only steering messages are queued or UI Prompt’s queue editor is inactive.

### Side chat

Run `/side` to open or resume one chat in the right third of the terminal. `/side Why add jitter?` starts a fresh chat with that question. Side asks before replacing a conversation or draft. **Esc** hides the drawer without cancelling. Reopen it with `/side`.

| Shortcut | Action |
|---|---|
| Alt+N | Start a new chat. Confirm to discard the current chat and stop any running reply. |
| Alt+A | Append new completed questions and answers to main as a collapsible reference. This leaves your draft alone and requests no reply. If main is working, Pi appends after the current turn. |
| Alt+P | Save Side as an independent Pi session with its model, thinking level and tool history. Open it in a focused pane beside main, or below it on narrow terminals. |

For automatic splits, run Pi directly in Herdr TUI, Herdr Desktop (`herdr-app`) or Rex with `pi` on `PATH`. Otherwise, Side shows a `pi --session` command to resume the saved chat. The original main session stays open. Its transcript is not copied into the new session.

Inside Side, press Enter to ask a question. Slash commands and mentions are literal text. Scroll with the wheel or Alt+U / Alt+I. Alt+S stops a reply or retries a failed one. The temporary chat clears on branch navigation, session switch, reload or exit.

Side sees main’s current conversation and recent tool output, including running commands, but not pending messages. It runs enabled tools and hooks in memory. **Both sessions share the working directory.** Use Tasks, Background and Schedule in main. If an append will not fit, run `/compact` in main and retry.

## Terminal status and notifications

When Pi runs directly in Herdr Core (`HC_TERMINAL_ID`) or Rex (`REX_BLOCK`), Subagents sends a separate [OSC 7501](https://superlogical.com/rex/docs/build/program-status) record for each task. Pi still reports the parent session. Notify skips OSC 777 reply previews to avoid duplicate alerts. The terminal decides whether to show a notification.

Other terminals, including nested tmux and screen sessions, keep the OSC 777 fallback. Start Pi with `PI_PROGRAM_STATUS=1` to force status reporting, or `PI_PROGRAM_STATUS=0` to disable it. A multiplexer can still filter these sequences.

To control only the reply previews, use `PI_NOTIFY=always pi` to keep them alongside status reports or `PI_NOTIFY=never pi` to turn them off. Detached children never send previews.

## Prompt templates

- Run [`/proof`](prompts/proof.md) after a change to ask for evidence that it works.
- Run [`/fix-cr-findings`](prompts/fix-cr-findings.md) after a code review to fix and verify confirmed issues users can encounter.
- Run [`/desktop`](prompts/desktop.md) with an app and task in your [desktop session](#desktop-control).

### Desktop control

Start Pi in a terminal on the desktop you want to control. The package installs [Vercel Labs’ agent-desktop](https://github.com/vercel-labs/agent-desktop) on Linux, macOS and Windows (x64 and arm64) unless you omit optional dependencies. No separate CLI or server is needed.

Try `/desktop In the open text editor, type Hello into the empty untitled document. Leave it unsaved.`

**One approval covers the whole desktop for one agent run**, including physical input (`--headed`). Pi can move your pointer, change focus and send keystrokes. App content and screenshots can go to your model. Focus Pi and press Esc to interrupt. An action already sent may finish. Tell Pi when to resume and approve the new run. This approval governs the Desktop tool only, not shell commands.

For a readiness check, ask `/desktop Run status only.` Linux needs a session bus and AT-SPI accessibility support. Wayland input and capture depend on the compositor. macOS may require Accessibility and Screen Recording permissions. Windows apps running at a higher privilege level may be inaccessible.

On Hyprland, if `agent-desktop` cannot capture a single window, `screenshot --window-id ID` uses `hyprctl` and a version of `grim` that supports `-T`. Pi requires a unique match by process ID and window title. If two Chrome windows have the same title in the same process, change one tab and retry. Pi never substitutes a display capture or a screen crop for a window request.

## Skills

Type `$` at the start of a message to browse skills and prompt templates together. After a space, `$` offers only skills. Pick a template such as `/fix-cr-findings` to insert its command, then add any arguments before sending. `/` suggests commands only. You can still type a template or skill command in full.

If a template is missing from `$`, check its filename. Pi treats spaces as argument separators and runs built-in, extension and skill commands before templates. Rename a conflicting file such as `model.md` or `model notes.md` to `model-notes.md`, then run `/reload`.

The most frequently picked items come first, with alphabetical ties. Use ↑ and ↓ to browse, or type more to switch to Pi’s fuzzy search. Accepting a suggestion with Tab, Enter or a click counts, even if you never send the prompt. Browsing, pressing Esc, and typing a name yourself don’t count. Pi saves one name per pick in `skill-picker.log` in your Pi agent directory (normally `~/.pi/agent`), across projects and sessions. Template names include the leading `/` so a skill with the same name keeps its own count.

In Pi’s interactive editor, type `$gh` and press Tab or Enter to insert `$github`. Try `$github check CI` or `check CI with $github`. Use one distinct skill per prompt. To write a literal name, escape it (`\$github`) or put it in backticks.

Pi still chooses skills from ordinary requests. You can also type `/skill:github` in full, even with Skill Picker disabled.

Pi includes the [shared skills](../README.md#shared-skills): `$commit`, `$github`, `$grilling`, `$mise`, `$reporting-issues`, `$restack`, `$review`, `$ship`, `$testing-with-playwright`, and `$uv`.

In Pi, [`$review`](../skills/review/SKILL.md) uses [Subagents](docs/subagents/README.md) to start one reviewer by default. If the parent splits the review by domain, each reviewer starts with fresh context. Enable the extension and use a persistent Pi session with tmux available. Try `$review uncommitted`, `$review branch main`, `$review commit HEAD`, `$review pr 123`, or `$review folder pi/extensions`. With Skill Picker disabled, use `/skill:review`.

`$pi-intercom` guides the agent through messaging other Pi sessions, answering pending questions, and handing off work. It ships with `pi-intercom`. For this bundle’s Subagents extension, target the live `childId` from `task_status`.

The skills guide the agent. Pi no longer redirects Python commands or blocks pip and Poetry.

## Development

Follow the [mise setup](../README.md#development), then run `mise run check` and `mise run test` inside `pi/` for Biome checks and offline tests. These tasks use the root npm workspace, including shared skills. See [Subagents tests](test/subagents/README.md) for optional checks and [Web development](docs/web/README.md#development) for type checks and live requests.

Run `node --test pi/test/intercom/*.mjs` for the Intercom terminal tests. The [Escape regressions](https://github.com/nicobailon/pi-intercom/pull/241) run in CI and check that a delivered message survives exactly once without starting a turn after cancellation. They press Escape in tmux rather than calling the SDK's abort methods.

To compare against a local upstream checkout with its dependencies installed, set `PI_TEST_INTERCOM` to that checkout's absolute path and run `node --test pi/test/intercom/escape.mjs`. This selects its extension and CLI together. The tests use `pi` from `PATH`, private broker and tmux sessions, and a scripted local model. Set `PI_TASK_EVIDENCE` to an existing directory to keep JSON traces of CLI sends and model requests.

The [Pi CI workflow](../.github/workflows/pi.yml) and `mise run //:test:full` run installation and terminal tests on Node Pi and Bun Pi. Bun Pi uses the matching standalone Linux x64 release and checks that its embedded JavaScriptCore has JIT enabled. Node Pi also runs the shared unit tests. When upgrading Pi, update the archive SHA-256 in [the runtime script](test/runtime.sh).

Markdown-only changes skip CI, including edits to `SKILL.md`. The `select` job compares the whole push or PR and lists the selected tests in the run summary. An extension change runs its own tests, affected integrations and the Git installation test on both runtimes. Web TypeScript test edits alone run only web checks (tests, type checking and dependency audit). Node-only tests skip Bun Pi.

When adding an extension or cross-extension dependency, update [the selection rules](test/selection.mjs). Shared helpers, unknown inputs, missing Git history, nightly runs and manual runs select the full suite. CI spreads large selections across up to four jobs per runtime. To replay one job locally, pass its `files` array from the `lanes` output as `PI_TEST_FILES` and set `PI_RUNTIME` when running `node pi/test/ci.mjs`.

On pull requests and pushes to `main`, the Pi suite runs the three-minute stall scenario with a 3× clock. The 60-second wait and heartbeat checks still use real time. Nightly (02:17 UTC) and manual runs use real time throughout.

To reproduce the Bun Pi suite from the repository root, put the extracted directory containing `pi` first on `PATH` and run `PI_RUNTIME=bun PI_TASK_LONG=fast node pi/test/ci.mjs`. Node runs the test harness in both lanes. Use `PI_TASK_LONG=1` for the nightly suite. Both include the Git installation test. `npm test` puts the workspace's Node CLI first instead.

Run `npm run test:install` to test the GitHub install command against the local Git HEAD in a temporary Pi profile. This may need npm registry access. Uncommitted edits are excluded.

Run `BROWSER_LIVE=1 npm run test:install` to test Pi against a local form in Chromium, verify isolation from saved logins, and exercise the standalone CLI’s dashboard and dummy credential fills.

### Amp orbs

Amp runs `.agents/setup` for fresh orbs to prepare both development targets,
tmux and Herdr. It does not register this checkout or replace your `pi` command.
Use `mise exec -- ./node_modules/.bin/pi --version` to check the workspace CLI.
The [installation test](test/install.mjs) uses a temporary Pi profile.

Amp snapshots the prepared environment. New orbs using a matching snapshot skip
setup and reuse the installed dependencies. When a snapshot is stale, Amp updates
the checkout and reruns setup; npm reuses its download cache. Waking a paused orb
does not reinstall dependencies, so no `.agents/resume` script is needed.
