# Browser

Ask Pi to reproduce a UI bug, check a form or capture a screenshot of your app. Browser runs Playwright in fresh headless Chromium. It doesn't attach to your desktop, open a Terminal Browser pane, provide live guidance or reuse saved profiles. Existing profiles stay on disk for the standalone CLI.

The [Git install](../../README.md#install) includes the [testing-with-playwright skill](../../../skills/testing-with-playwright/SKILL.md) and Playwright CLI. The standalone Pi binary also needs Node.js 22.19+ on `PATH`. Ask Pi to run `browser` with `["--version"]` to check the launcher. The first `open` downloads Chromium if needed. Linux may need [system libraries](https://playwright.dev/docs/browsers#install-system-dependencies).

Use `goto` or `tab-new` to keep working in the session. `close` and normal Pi shutdown remove temporary files, including screenshots. Save anything you need first. Profile isolation is not a security sandbox: Playwright supports `run-code` and Pi can run shell commands.
