# Archive on hover

Hover over a session in the desktop Coding sidebar (including Pinned). Click the archive box beside **⋯** to archive that session without opening it first. Restore it from Archive. The button uses Roam’s own icon, translated menu label and Archive action. It stays hidden while the session is working and appears once work stops if the menu is ready and Archive is allowed.

To verify, rest the pointer on the archive box. The Archive tooltip should appear above it with the same styling as Settings. Try an inactive session and the active one, then restore both. Check that project rows and the phone menu are unchanged. Disable `mtgr.hover-archive` to revert.

Roam 1.10 and 1.11 expose the rail menu model but no per-row button slot. The web plugin locates the stock row link and **⋯** button by their `data-coding-*` attributes. If those anchors disappear, use the normal menu.
