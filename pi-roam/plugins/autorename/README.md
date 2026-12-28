# Auto Rename

Pi Roam 1.12 or later uses the session model to name a new session after you send the first prompt. The reply can run in parallel. If generation fails or the agent lacks Rename, Roam keeps its usual first-message title. A different name chosen while generation runs takes priority.

Open the command menu in a session and choose **Auto-rename session** to generate a replacement from the current conversation. Search for `/auto-rename` in the menu, not the message field. This needs Send and Rename permissions. The command cancels any pending first-prompt title and includes the conversation summary, tool calls and up to 2,000 characters of each tool result.

Each generation uses one extra request to the session model. It runs no tools and adds no messages to the transcript.

Both bundles and the sidebar updater install the plugin. Disable **Auto Rename** in Plugins to keep Roam’s normal naming behavior.
