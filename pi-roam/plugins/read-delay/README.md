# Read delay

On Pi Roam 1.12+, opening a session briefly leaves it unread. The native dot clears after 1.5 uninterrupted seconds with the window focused, the transcript visible and at most a quarter of a screen left to scroll. Switching away or scrolling up resets the wait. Sending a reply successfully clears the pending answer immediately. A new answer gets its own wait.

Install separately from the repository root with `pi-roam plugin install "$PWD/pi-roam/plugins/read-delay"`. Disable **Read delay** in Plugins to restore native timing. No separate read history is stored.

The plugin wraps Roam’s Transcript and Composer components. It leaves existing replacements alone and uses native timing when it cannot find `data-transcript-scroller`. It does not create a dot where Roam has none, including sessions with no previous read mark.
