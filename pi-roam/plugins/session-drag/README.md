# Drag sessions to projects

In the desktop Coding sidebar, drag a session title (including a pinned one) onto a project name. The original row dims and the title follows the pointer, wrapping to two lines if needed. Release when the project highlights. The project can be collapsed. A pinned session stays in Pinned. Press Escape before releasing to cancel.

To move a project session back to Global, drag it onto **Move to Global**. This replaces Search only during the drag, even if Global has no sessions. Drop or cancel to restore Search.

Dragging uses Roam’s Move permissions and default options. When Roam offers a working folder at the destination, the session follows it. Use **⋯ → Move** instead to choose which options to apply.

Moving into a shared project can give its members access without prompting. Roam’s preview reports losses, not new access. If it reports lost access or resources, cancel the warning and use **⋯ → Move** to review the details.

Roam exposes session drags for mentions but no project drop slot. The plugin recognizes the stock sidebar’s `data-coding-*` rows. To verify, move a Global session onto a project, expand it and check that the session appears there. Dragging into the composer should still insert a mention. Disable `mtgr.session-drag` to remove the drop targets without moving sessions back.
