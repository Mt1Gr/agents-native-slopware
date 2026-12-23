# Browser

Ask Pi to interact with a site. The [normal Git install](../../README.md#install) includes Playwright CLI and the [shared skill](../../../skills/browsing-web/SKILL.md). Pi registers the tool at startup, loads its runtime on first use and downloads the matching Chromium build on the first `open`. Later sessions reuse the download. Linux may need [system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies). Pi never runs `sudo` for you.

If you use a standalone Pi binary, make sure Pi can find Node.js 22.19+ on `PATH`. You don’t need a global Playwright install. To check the launcher without downloading Chromium, ask Pi to run the `browser` tool with `["--version"]`. It should report the [pinned Playwright CLI version](../../../skills/browsing-web/scripts/package.json). The first `open` reports download percentages separately for Chromium and FFmpeg.

## Get guidance while you click

Ask “Guide me through this form while I click.” Where the service permits Playwright, Pi keeps the original tab and fits it to the pane. Pick what to share for this task and site: **Private**, page labels, a screenshot area, or both. The choices depend on site rules as understood by the agent and whether the model accepts images. Shared observations enter model history. Pi can respond to changed headings and controls after a click without a “next” message. While busy it keeps only the latest update.

Select **Choose area** and drag around a safe region such as a step heading. In screenshot-only mode, each selection shares one image. Pi cannot check for scrolling without page access. When you allow both labels and screenshots, Pi can share changes in that rectangle after clicks. Keyboard input, scrolling, resizing and navigation clear the live selection.

**Pause before sensitive steps**, including login and payment. Page filters cannot detect every secret or layout change. Pause discards unsent updates, but cannot recall anything already sent. **Resume** restores observation only. Switching conversation branches keeps the tab open but requires fresh consent for sharing. To return control, tell Pi to continue and confirm the handback. This reads a fresh page snapshot.

For a split, run interactive Pi directly in Herdr TUI, Herdr Desktop or Rex Terminal with `terminal-browser` on `PATH` (tested with 0.19.0). Herdr TUI needs `kitty_graphics = true` under `[terminal]` and a graphics-capable terminal. Pi uses a separate viewer profile and leaves your terminal settings alone. Narrow terminals split below. If the viewer cannot open, Pi shows a private loopback link. Keep it private and forward its port over SSH when remote. Only one viewer can control the tab. Ask Pi to show the guide again after a disconnect. The same one-hour limit as takeover applies.

If the service rules out Playwright, use your regular browser and ask for a walkthrough. Where synthetic input and local agent controls are allowed, Pi can also offer to open the public site directly in a separate Terminal Browser pane. This starts a fresh session without Playwright or automatic feedback. Close that pane when finished.

## Watch or take over

- “Let me watch you work” opens Playwright’s dashboard while Pi continues.
- “Show me” pauses browser actions after the current one. Select the tab in the dashboard and enable interactive mode with the padlock. Your clicks and typing reach the running page.
- Turn off interactive mode and tell Pi “Continue.” Pi reads the page again before acting. Closing the viewer alone leaves automation paused.

**Headless takeover lasts one hour by default.** Dashboard clicks and typing don’t extend it. Ask Pi to show you the page again before the hour ends to restart the timer without reloading. If it expires, Chromium closes and unsaved edits are lost.

The dashboard listens on loopback. On a remote machine, use a private SSH tunnel as directed by the tool. Anyone who can reach the dashboard can control the session. Never publish it. The dashboard toggle alone does not stop an agent using a shell.

## Reuse a login

Ask “Open Linear with my work profile and remember it.” Approve the association. Next time Pi can select the profile for that exact origin across projects. Ask for a fresh browser for a signed-out test. With multiple matches, specify the account. A busy profile stays with its current owner. Subagents start without an inherited login.

When sign-in is needed, the browsing skill tells Pi to use any authorized password manager CLI available on its `PATH`, including custom wrappers. No browser alias is required. Pi can run the CLI locally and pass the matching fields directly to the login form without putting them in chat. If the vault is locked or a device needs your touch, Pi asks for that step, then continues the task. Never paste secrets into chat.

Managed sessions ignore your global Playwright CLI configuration. Use the same spelling for a profile across projects: `Work` and `work` cannot be separate profiles. If someone deletes or replaces the profile while you’re approving an open, Pi stops so you can choose again.

Browser keeps its data under `$XDG_DATA_HOME/agents-browser` (default `~/.local/share/agents-browser`). Named profiles stay there after shutdown or uninstall. Ask Pi to forget a profile to delete **all** its saved site data after confirmation. Temporary session files, including screenshots, are removed on normal shutdown. Save files you want to keep first. A forced exit can leave private files behind. A browser restart can restore cookies but loses unsaved edits.

## Optional interactive 1Password shortcut

For a trusted agent, install and sign in to [1Password CLI](https://developer.1password.com/docs/cli/). In the private data directory above create `credentials.json` with an alias, exact origin and [secret reference](https://developer.1password.com/docs/cli/secret-reference-syntax/), never a password. For example:

```json
{
  "work-login": {
    "origin": "https://login.example.org",
    "reference": "op://Work/Example/password"
  }
}
```

Ask Pi to open that login page using `work-login`. Approve loading the field and confirm the fill on the intended page. Playwright reads the value from a private temporary file at launch. The helper removes it after launch and passes a generated name to `fill`. Only this shortcut requires loading at launch. A trusted local integration such as Keeper CLI with Playwright can sign in on an existing tab after verifying the account, page, frame and submission destination.

If a credential contains a double quote, backslash or control character, Playwright can miss it during redaction. Pi opens the page without loading that credential. Use takeover only if no safe sign-in path is available or a step requires you personally.

**Only use trusted agents and sites.** The browser tool supports Playwright CLI commands including `eval` and `run-code`. Neither Playwright redaction nor profile separation protects secrets from an agent with shell or script access. A site can read a filled value. Avoid tracing, screenshots and recording during login.
