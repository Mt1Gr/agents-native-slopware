# Review first

In Coding, each project and the projectless list show unread sessions first, then failed, working and idle sessions. Ties keep Roam’s latest activity first. Pins and Archive stay put. Open an unread answer and its row moves back into the idle group when Roam clears the blue dot.

The plugin follows Roam’s own indicators. In Roam 1.11, a first answer without a previous read mark has no unread dot, so it stays with idle sessions.

Both bundles include Review first. To install just this plugin from the repository root:

```sh
pi-roam plugin install "$PWD/pi-roam/plugins/review-first"
```

Disable **Review first** in Plugins to restore the default order. No session data or preferences change.

Roam has no session sort hook. A hidden `CodingRailSections` contribution scopes CSS to the native Elanor list. It relies on the stock `data-coding-item-of` and `data-session-mark` attributes. Browsers without `reading-flow` support keep DOM order for Tab and screen readers. The optional [session navigation](../session-nav/README.md) shortcuts follow the visible rows.
