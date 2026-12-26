---
description: Work in an existing desktop app with Vercel agent-desktop
argument-hint: "<app and task>"
---
Desktop task: ${@:-Ask me which app and task before observing the desktop.}

Use only the `desktop` tool. Locate the requested window with `list-windows`, then use `snapshot` and its accessibility refs. Check the result in the app. Ask before capturing a whole display or switching apps. If access is denied, stop. Leave permissions and secrets to me.

Stop observing and acting when the task ends, I take over, or a step requires secrets or personal approval. Wait for explicit handback and recheck the target before resuming.
