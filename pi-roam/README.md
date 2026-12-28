# Pi Roam

Opinionated additions to stock Pi Roam. Pick what helps your workflow and leave the rest. Each addition should explain what it changes, why it helps, and how to undo it without resetting unrelated settings.

## Install the Roam bundle

Run this on the server host with the default Pi Roam 1.10+ server running, Git, curl, Node.js 22.19+, npm and `pi-roam` on PATH. Pi TUI is not required.

On Pi Roam 1.11+, both bundles include [Worktrees](plugins/worktrees/README.md). By default, sending the first message in a Git session creates an isolated checkout and **runs repository setup without confirmation**. Other folders stay as they are. Choose the mode under **Project Settings → Share → Worktrees** or change setup and cleanup under **Global Settings → This Pi**. After 30 days without code changes, cleanup deletes managed checkouts and branches even with uncommitted or unpushed work.

```sh
curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s roam
```

Verify by typing `$lplan` and `$grilling` in the composer. [lplan](skills/lplan/SKILL.md) presents numbered proposals in Roam. [grilling](../skills/grilling/SKILL.md) stress-tests a plan; ask “grill me”.

After a code review, type [`/fix-cr-findings`](../pi/prompts/fix-cr-findings.md) to fix and verify confirmed issues users can hit. Both bundles and the sidebar updater link Pi TUI’s template into `~/.config/pi/prompts/` without replacing an existing file or link. Enable **Home folder templates** if the command is missing.

The command installs the skills, [Skill Picker](plugins/skill-picker/README.md), [Hover Archive](plugins/hover-archive/README.md), [Double-at](plugins/double-at/README.md), [Focus message input](plugins/focus-input/README.md) (Ctrl+I), [Selection actions](plugins/selection-actions/README.md), [Session navigation](plugins/session-nav/README.md), [Drag sessions to projects](plugins/session-drag/README.md) and the [sidebar updater](plugins/slopware-updater/README.md). Type `$` at the start of a message to see skills and prompt templates, most used first. Enable **Home folder skills** and **Home folder templates** in Roam if disabled. The updater fetches hourly without systemd. Other recipes stay off.

Hold **Ctrl** (or **⌘** on Mac) for [Shortcut hints](plugins/shortcut-hints/README.md) beside supported controls. The [bundled defaults](config/README.md#shortcut-defaults) apply to everyone on that Pi. **Alt+Enter** opens New session and **Alt+J** opens its project picker. **Alt+Shift+Enter** replaces Alt+Enter for sending to the other recipient in shared sessions. Enter still steers and Ctrl+Enter queues a follow-up.

On Pi Roam 1.11+, the bundle also includes [Personal YOLO](plugins/personal-yolo/README.md), off by default. Both installers and the sidebar updater skip it on 1.10. On a Pi only you use, the title-bar **YOLO** button gives all session agents Global Admin, overriding restricted roles. Roam makes shared sessions private and leaves them private after cleanup. Turn YOLO off and verify cleanup before sharing or disabling the plugin.

Both bundles include [Review first](plugins/review-first/README.md). Each project and the projectless list show unread, failed, working and idle sessions in that order, newest first within each group. Disable **Review first** in Plugins to restore activity order.

On Roam 1.12+, both bundles and the sidebar updater include [Read delay](plugins/read-delay/README.md). A quick visit keeps the unread dot. Stay near the bottom with the window focused for 1.5 seconds or send a reply to clear it. Disable **Read delay** in Plugins to restore native timing.

If you have an earlier standalone updater, rerun the Roam command once. Both bundle commands fast-forward a clean installed `main` checkout, register the bundled plugins from it and upgrade an unmodified copy of the old updater. Review pending changes in **Plugins** and choose **Apply** once to load the upgraded updater. Apply includes unrelated pending edits. The old sidebar button alone cannot upgrade its separate copy.

Both installation and sidebar updates discover every `SKILL.md` one directory below [shared skills](../skills/) and [Roam skills](skills/). They link each skill directory into `~/.config/pi/skills/`, so edits and supporting files follow the checkout. New skills need no manifest entry. Existing links to same-named Pi TUI skills are preserved and remain managed by Pi TUI. Duplicate folder names or other conflicting local skills stop preparation before any new links are created.

For later updates, click the green arrow beside Inbox. **No confirmation:** it runs the fetched bundle preparation, updates skills and browser dependencies and installs new [bundled plugins](bundle.json) for everyone on this Pi. It reloads changed bundled plugins without a global Apply. It also syncs [shortcut defaults](config/README.md#shortcut-defaults), respecting conflicts and explicit removals. If you rerun a bundle command instead, review pending edits in **Plugins** before choosing **Apply**.

Both installers and sidebar updates [migrate unmodified standalone plugins](plugins/slopware-updater/README.md#standalone-plugins) to the checkout. They keep the originals and back them up first. Disable individual plugins to keep them off. Removing a source allows the next bundle install or update to add it again.

The [Everything command](../README.md#everything) also installs Pi TUI and links its shared skills into `~/.agents/skills/`. Those links follow `pi update`. To migrate `$browsing-web` to `$testing-with-playwright`, run `pi update` before updating Roam, or rerun Everything. Remove the links before removing the Pi TUI package.

To remove the updater, run `pi-roam plugin remove ~/.local/share/mtgr.slopware-updater`. This leaves the copied folder and the skills in place.

## Desktop control

Try `/desktop In the open Chrome tab on example.com, follow Learn more, tell me what IANA says and go back.` The agent operates Chrome on the machine running the conversation’s shell, even when you send the request from your phone. For development in a separate headless Chromium session, use `$testing-with-playwright` with Playwright.

Both bundles and the sidebar updater install Vercel’s `agent-desktop` and link the [Roam template](prompts/desktop.md). Enable **Home folder templates** if needed. The shell needs the bundle and access to a logged-in [desktop session](../pi/README.md#desktop-control) on that machine. Installing on a server doesn't install anything on a separate worker. The Pi TUI Hyprland screenshot fallback is specific to its extension.

**Use a trusted session.** Roam uses existing shell permissions. The template asks the agent to get permission before physical input, but unlike Pi TUI there is no enforced approval dialog. App contents can reach the model. Stop the run to interrupt it. Removing the `~/.config/pi/prompts/desktop.md` link hides the shortcut until the next bundle update; it doesn't revoke shell access.

## Rename a session

[Auto Rename](plugins/autorename/README.md) names a session after the first prompt on Roam 1.12+. Choose **Auto-rename session** in the command menu to use the current conversation instead. Each uses one extra request to the session model with Pi TUI’s title guidance: your language, under 80 characters, preferably six words or fewer. The plugin saves the name directly.

Roam agents with Rename permission can rename the current session using `pi__things__workspace__rename` with just `name`. Check the session title itself: some models confirm a rename without calling the tool. If that happens, give the agent the exact call, replacing the example title:

> Rename this session using Code Mode: `return await tools.pi__things__workspace__rename({name: "Release checks: Pi + Roam"});`

## Development

Follow the [repository mise setup](../README.md#development). For Roam alone, use `mise run //pi-roam:setup` instead of the root setup task. Skip `install.sh` when developing: it installs skills from GitHub's `main`, not your working tree.

Inside `pi-roam/`, run `mise run check` for Biome lint, formatting, import order, TypeScript and plugin validation, then `mise run test` for offline tests. Run `mise run fix` to apply safe Biome fixes. None of these commands needs a running Pi. The SDK, CLI and page testing libraries live in `pi-roam/node_modules`, outside the Pi TUI workspace. Find the version-matched guides in `pi-roam/node_modules/@earendil-works/pi-roam/docs/`, starting with `pi-roam.md`, `writing-plugins.md` and `testing.md`.

`pi-roam plugin check` checks each plugin as a standalone package. Keep each plugin’s SDK dev dependency aligned with the version in `pi-roam/package.json`. Roam uses underscores for hyphens in generated tool names. The check prints those mappings for the 12 shipped hyphenated IDs and fails on other SDK warnings, including new hyphenated names. Keep existing IDs stable so users retain their settings and stored data.

### Before a Roam upgrade

Set `CHROMIUM_BIN` to the absolute path of Chrome or Chromium. From the repository root, run `mise exec -- npm --prefix pi-roam run test:upgrade` in separate stable and candidate checkouts with the same browser and plugin tests. This runs the checks above and every `plugins/*/test/browser.mjs` scenario. `test:browser` runs just the Chromium part. The regular CI job stays browser-free.

The browser tests use disposable Roam servers, a scripted model and desktop or emulated phone viewports. They print the Roam version, build fingerprint and browser version. Set `PI_ROAM_SHOTS` to a private directory for failure screenshots. Keep the first failure and compare the same action on both builds. A missing browser, skipped scenario or timeout blocks the upgrade.

To isolate Hover Archive from `pi-roam/`, run `node --import @earendil-works/pi-roam/v1/testing/register --test plugins/hover-archive/test/browser.mjs`. Keep `--test` so the SDK cancels pending waits and closes Chromium at the two-minute deadline.

The [Worktrees browser scenario](plugins/worktrees/test/browser.mjs) sends the first message from Coding and checks the agent’s actual folder in a fresh `git init`, a committed local repository and one with `origin`. The worker tests separately check inventory and Code Mode tools.

For a source preview, build Roam and its workspace dependencies from the same revision, including Chord. Never replace the published pins with that preview. For the Bash inheritance comparison, set `ROAM_TEST_RECIPES` in both runs to the same absolute `docs/recipes` directory from the candidate SDK. Compare the native Admin and YOLO diagnostics: if a denied command starts running, pause the upgrade for review even if both roles agree. Repeat with the published package before shipping.

## Install the shared and Roam skills

To install just the skills or add daily fetching to an existing install, run the following from the repository root. You need Git, Node.js 22.19+, npm, and a running systemd user manager for the optional timer:

```sh
./pi-roam/install.sh --daily-fetch
```

This clones GitHub's `main` into `~/.local/share/agents-native-slopware` separately from your development checkout, installs locked browser dependencies without lifecycle scripts, and links all [Roam skills](skills/) and [shared skills](../skills/) into `~/.config/pi/skills/`. Enable Home folder skills in Roam. Existing unrelated skills stay untouched. A conflicting name stops installation. No recipes are applied. Omit `--daily-fetch` to install without scheduling a timer.

The `pi-roam-slopware-fetch.timer` user timer fetches daily without merging. Review and apply fetched changes when ready:

```sh
cd ~/.local/share/agents-native-slopware
git diff HEAD origin/main -- pi-roam/ skills/ package-lock.json
# After reviewing:
git merge --ff-only origin/main
```

Existing links follow the updated files. Rerun the installer after merging new skill directories or browser dependency changes.

To stop automatic fetching, run `systemctl --user disable --now pi-roam-slopware-fetch.timer`. To uninstall, remove only symlinks in `~/.config/pi/skills/` pointing into that checkout. This leaves the clone and disabled unit files in place.

## Start with the configuration skill

Ask Pi Roam, Amp, or another agent with this checkout:

> Read `pi-roam/skills/pi-roam-config/SKILL.md`. I want to change a shortcut just for me. Check for conflicts and explain how to do it without changing anyone else's bindings.

The skill is separate from the [Pi TUI bundle](../pi/README.md). The optional [Slopware updater](plugins/slopware-updater/README.md) shows a download arrow before Inbox. Click gray to check or green to install. It works without a chat or model call.

## Where additions belong

| Directory | Use it for |
| --- | --- |
| [config](config/) | [Ctrl+L to change models](config/change-model.md) and other native configuration recipes. |
| [skills](skills/) | Procedures specific to Pi Roam, regardless of which agent runs them. Keep harness-independent workflows in [shared skills](../skills/). |
| [prompts](prompts/) | Reusable prompts for Roam sessions. |
| [plugins](plugins/) | [Skill Picker](plugins/skill-picker/README.md) (`$` completion) and the [sidebar updater](plugins/slopware-updater/README.md). |

Keep the repository focused on reusable changes, not copies of a running Pi. For example, share a shortcut recipe and its rationale rather than an entire keyboard profile.
