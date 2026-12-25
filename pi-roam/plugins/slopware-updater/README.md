# Slopware updater

Owners always see a download arrow before Inbox in the Coding sidebar. Click the gray arrow to check immediately, without installing. A brief checkmark means no update is available. The arrow turns green with a dot when a clean update containing the bundle manifest and preparation script is available. **Clicking the green arrow runs the new revision’s bundle preparation and installs its bundled plugins for everyone on this Pi**, without a confirmation dialog. Only use this with a repository you trust. The spinner becomes a brief checkmark on success or an amber retry arrow on failure. Retrying a failed check only checks again.

The server fetches the official GitHub `main` 15 seconds after startup and hourly thereafter, retrying a failed check once after two minutes. Returning to a tab checks only if overdue. No timer setup, model or GitHub token is needed. The button depends on Roam’s Coding footer and Inbox data attributes; if these change it stays hidden.

The updater checks the remote, branch, clean tree, ancestry and exact offered commit before fast-forwarding `~/.local/share/agents-native-slopware`. [Bundle preparation](../../prepare.sh) refreshes locked browser dependencies without lifecycle scripts, links new skills and prepares the separate updater copy. Roam registers new [bundled plugins](../../bundle.json) and rechecks changed ones individually, updater last. No global Apply, shortcut changes or unrelated plugin reloads. Off switches and plugins from other sources are respected. Disable rather than remove a bundled plugin to keep it off.

A failed rollout is not a rollback. A marker in the clone's `.git/slopware-pending` keeps the merged revision retryable even after a restart. Fix any local conflicts or dependency access problems and click retry. If migration or a plugin build fails, review Plugins and the installed checkout. Do not edit the installed updater copy in place.

Install or migrate using the [Roam bundle](../../README.md#install-the-roam-bundle). Disable the updater in Plugins to stop its background checks. Run `mise run test:roam` for offline tests.
