# Sidebar session navigation

Use **Previous sidebar session** or **Next sidebar session** in Coding's command menu. The [bundle shortcuts](../../config/README.md#shortcut-defaults) assign Ctrl+Alt+↑ and Ctrl+Alt+↓. Left and right use Roam's own tab commands and don't need this plugin.

Open a session with at least one other session listed. Move down, then up to return. Navigation follows the rendered sidebar order, including pinned sessions once, wrapping at either end. It skips places, archived rows and unloaded sessions. If the current session isn't listed, nothing moves.

Roam 1.10 and 1.11 expose rail sections but not their combined order. The commands follow the stock sidebar's `data-coding-row` links and `aria-current` marker. A replacement sidebar without these markers won't work.

Both bundles include the plugin. Disable **Sidebar session navigation** in Plugins to turn it off, or change bindings in **Your settings → Keyboard shortcuts**. Native pane focus remains Ctrl+; followed by an arrow.
