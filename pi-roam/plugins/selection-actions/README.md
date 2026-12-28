# Selection actions

Select text inside a Pi answer, user message or HTML widget in a writable session. **Reply** appends an editable Markdown quote to the draft without replacing selected draft text or sending it. The composer gets focus. Select another passage to add another quote. **Copy** takes the visible text. **Copy as Markdown** reconstructs formatting from the selection, so syntax such as fence languages and heading levels can differ from the source.

Try selecting a phrase containing inline code. Use the curved arrow to reply, the overlapping pages to copy plain text or the angle brackets to copy Markdown. On desktop, hover over any icon to see its label. Paste each copy into a text editor: only the Markdown version should include the backticks. If a copy icon turns red, check that Roam is open in a secure browser context and allow clipboard writes, then retry. Escape dismisses the toolbar.

In a Coding session, **Reply** from an HTML widget opens the main Chat tab, even when the widget shares its tab group or a subagent is open. Select rendered text outside editable fields. Standalone widgets have no session composer. Widget selections use Roam's sandboxed frame bridge, which can change between Roam versions. Review the quote before sending: the widget supplies the selection.

Both bundles include this plugin. Disable **Selection actions** in Plugins to turn it off. Roam exposes the composer through a plugin slot, but selection uses the stock transcript's DOM markers. Replacement transcripts may not expose them.
