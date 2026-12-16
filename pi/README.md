# Pi extensions and skills

Install twelve Pi extensions and six skills directly from GitHub, or [enable just one extension](#enable-just-one-extension). No manual clone or npm install is needed.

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

All extensions and skills start enabled. Run `pi config` to disable any you don't want, then run `/reload` in an open Pi session.

Intercom connects local Pi sessions. Incoming messages can start a model turn by default. If you already installed `npm:pi-intercom`, disable one copy in `pi config` before reloading.

Tool Preview replaces `pi-codemode-compact`. If you installed Compact separately, run `pi remove npm:pi-codemode-compact` before reloading. Enable only one Code Mode preview renderer at a time.

**Reply previews may appear on your lock screen.** Disable Notify to keep them private.

### Enable just one extension

To load only Pi Web from the first launch, add this entry to the `packages` array in `~/.pi/agent/settings.json` **instead of** running `pi install`. If you already installed the bundle, replace its source string with this object. Leave other packages in place.

```json
{
  "source": "git:github.com/Mt1Gr/agents-native-slopware",
  "extensions": ["pi/extensions/web/index.ts"],
  "skills": []
}
```

Start Pi or run `/reload`. Pi downloads the whole repository but loads only the selected extension. For another extension, replace `web` with `auto-rename`, `bandwidth`, `claude-code`, `intercom`, `notify`, `project-path`, `skill-picker`, `subagents`, `thinking-arrows`, `thread-picker`, or `tool-preview`.

For Intercom with its companion skill, replace `web` with `intercom` and set `"skills": ["node_modules/pi-intercom/skills/pi-intercom/SKILL.md"]`.

### Update or remove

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
| Bandwidth | Run `/bandwidth` to preview replies. Use ← → to choose Minimal (1 short sentence), Brief (bullet outline), Medium (short paragraphs) or Full (default, unrestricted). A scrollbar appears when the preview overflows. Scroll with ↑ ↓. Enter saves for this branch; Esc cancels. |
| Auto Rename | Name a saved interactive session from the first prompt while Pi works. Existing names stay put. Run `/auto-rename` to replace the name using the current conversation. Each title uses one extra request to the selected model. |
| Tool Preview | Adjacent completed shell, file, search, Web, Subagents, MCP and compatible Code Mode calls share one line. The summary counts MCP calls by server (e.g. `playwright × 6`) and other Code Mode tools by name. Changed files and task status take priority. Running calls, failures, stalled tasks and Intercom messages stay visible. In fullscreen, click the summary to list calls, then a call to inspect Pi’s original output. Each Code Mode script expands as one call and shows only output the script emitted or returned. Ctrl+O toggles all output and Ctrl+T shows or hides reasoning. Disable and `/reload` to return to Pi’s normal view. |
| [Subagents](docs/subagents/README.md) | Run up to four agents that share your files and permissions. Use `/tasks` to inspect, steer, or resume them. |
| Thread Picker | Type `@@` in a prompt to search Pi history by title, project, branch, or session ID. Open Pi terminals appear first (●), then saved sessions (○), newest first. Each row shows the project and, when space allows, the checkout’s current branch and time since the last message. The picker skips this session and bundled subagents. Use ↑ ↓ and Tab or Enter to insert `@pi:<id>`. Esc dismisses the list. When you submit, the agent gets the session ID, live status and transcript path if available. Mentions never send messages or require Intercom. |
| [Intercom](https://github.com/nicobailon/pi-intercom) | Incoming messages show the sender on one line. Click a message in fullscreen to read it, or press Ctrl+O to expand all output. Press Alt+M or run `/intercom` to message another local Pi session. Agents can use the `intercom` tool with a live `childId` from `task_status`. |
| [Claude Code](https://github.com/earendil-works/pi-claude-code) | Run `/claude-code-status` to check your login, then select a model under **Claude Code Subscription (Experimental)**. Claude Code handles model requests while Pi runs the tools. |
| [Pi Web](docs/web/README.md) | Search with `web_search` and read pages with `web_fetch`. Check providers with `/web`. |
| Project Path | In fullscreen, click the underlined project name or branch on the prompt border to show the working directory. Click again to collapse it. Long paths wrap below the prompt when needed. On Omarchy, the label stays on the right and the compact footer stays enabled. |
| Skill Picker | Type `$` to browse loaded skills. Keeps skills out of `/` suggestions without changing Pi settings. |
| Thinking Arrows | Change thinking effort with Shift+↑ or Shift+↓. Save the default with Ctrl+S. |
| Notify | Show up to 200 characters of the final reply in a desktop notification unless terminal status takes over. |

## Terminal status and notifications

When Pi runs directly in Herdr Core (`HC_TERMINAL_ID`) or Rex (`REX_BLOCK`), Subagents sends a separate [OSC 7501](https://superlogical.com/rex/docs/build/program-status) record for each task. Pi still reports the parent session. Notify skips OSC 777 reply previews to avoid duplicate alerts. The terminal decides whether to show a notification.

Other terminals, including nested tmux and screen sessions, keep the OSC 777 fallback. Start Pi with `PI_PROGRAM_STATUS=1` to force status reporting, or `PI_PROGRAM_STATUS=0` to disable it. A multiplexer can still filter these sequences.

To control only the reply previews, use `PI_NOTIFY=always pi` to keep them alongside status reports or `PI_NOTIFY=never pi` to turn them off. Detached children never send previews.

## Choosing reply length

Minimal gives the outcome. Brief starts with the answer, gives each blocker or action its own bullet and nests evidence one level below. Medium explains causes and consequences in short paragraphs, using headings for distinct topics. Neither has a sentence cap. If you request a specific format, such as a table or numbered plan, the mode applies only to the surrounding explanation. Pi always shows the complete response.

If you change modes while Pi is working, the new mode takes effect once Pi finishes the current run, including queued prompts.

Opening `/bandwidth` sends the last completed reply’s text to the selected model in one extra request. You can read the original or press Esc to cancel while all three previews generate. Once they’re ready, switch between them instantly. Reopening with the same reply and model reuses the previews in memory. Full shows the original. Without a reply or if generation fails, the picker labels sample text as an example.

## Skills

In Pi’s interactive editor, type `$gh` and press Tab or Enter to insert `$github`. Try `$github check CI` or `check CI with $github`. Use one distinct skill per prompt. To write a literal name, escape it (`\$github`) or put it in backticks.

Pi still chooses skills from ordinary requests. You can also type `/skill:github` in full, even with Skill Picker disabled.

Pi includes the [shared skills](../README.md#shared-skills): `$commit`, `$github`, `$mise`, `$review`, and `$uv`.

In Pi, [`$review`](../skills/review/SKILL.md) uses [Subagents](docs/subagents/README.md) to start one reviewer by default. If the parent splits the review by domain, each reviewer starts with fresh context. Enable the extension and use a persistent Pi session with tmux available. Try `$review uncommitted`, `$review branch main`, `$review commit HEAD`, `$review pr 123`, or `$review folder pi/extensions`. With Skill Picker disabled, use `/skill:review`.

`$pi-intercom` guides the agent through messaging other Pi sessions, answering pending questions, and handing off work. It ships with `pi-intercom`. For this bundle’s Subagents extension, target the live `childId` from `task_status`.

The skills guide the agent. Pi no longer redirects Python commands or blocks pip and Poetry.

## Development

Run `npm test` from `pi/` for Pi's offline tests. See [Subagents tests](test/subagents/README.md) for optional checks and [Web development](docs/web/README.md#development) for type checks and live requests.

Run `npm run test:install` to test the GitHub install command against the local Git HEAD in a temporary Pi profile. This may need npm registry access. Uncommitted edits are excluded.

### Amp orbs

Amp runs `.agents/setup` for fresh orbs to install the locked npm dependencies
and tmux if missing. It puts the workspace's `pi` on `PATH` and registers this
checkout as a Pi package for the orb user. Start `pi` and use `/reload` after
editing extensions or skills.

Run `pi --no-session` for a fresh conversation without saving its history.
It still shares settings and workspace files. Use regular `pi` to debug
subagents because they require a persistent parent session. Setup leaves
authentication to you. For scripted scenarios without a model account, run
`npm test` or see the [subagent tests](test/subagents/README.md).

Amp snapshots the prepared environment. New orbs using a matching snapshot skip
setup and reuse the installed dependencies. When a snapshot is stale, Amp updates
the checkout and reruns setup; npm reuses its download cache. Waking a paused orb
does not reinstall dependencies, so no `.agents/resume` script is needed.
