# Slopware updater

Owners see a green circled arrow before Inbox in the Coding sidebar when the installed Slopware checkout has a clean fast-forward available. Click to confirm the displayed revision. This updates the installed skill, not Pi Roam itself or the development checkout. It never runs the installer or applies configuration recipes.

The check reads local Git refs on page load, on return, and every minute while visible. Use the [daily fetch timer](../../README.md) or fetch manually. A missing checkout, different remote, local changes, or diverged history hides the action. The button uses Pi Roam 1.10's footer and Inbox data attributes; if these change, no button is added. Disable the plugin to remove it.

## Local installation

The [Roam bundle](../../README.md#install-the-roam-bundle) installs the updater automatically. Its code stays separate from the checkout it updates. Review changes before replacing the installed copy and choosing **Apply** in Plugins, since that loads all pending plugin edits.

For a manual install instead, install the skills first. From this plugin directory, copy `*.ts`, `*.tsx`, `*.json` and `README.md` to a new `mtgr.slopware-updater/` folder in the Pi-specific plugins root reported by `pi-roam paths`. Review pending changes and choose **Apply** in Plugins.

For an offline check, run `node --test test/checkout.test.mjs` with Node.js 24+ and Git. The test only changes a temporary repository.
