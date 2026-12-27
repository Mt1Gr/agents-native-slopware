# Personal YOLO

Use this only on a Pi you alone can access. **Global Settings → This Pi → YOLO mode** starts off. Enabling it gives the agents of existing and new private sessions Global Admin, including across private projects. The title-bar link shows the mode for the whole installation, not the current session’s permissions. Select it to jump to the switch or review outstanding access without changing permissions.

Requires Pi Roam 1.11 or later in the 1.x series. Install with the [Roam bundle](../../README.md) or run `pi-roam plugin install ./pi-roam/plugins/personal-yolo` from this checkout on the server. No Pi TUI or core patch is required.

## Verify access

**Check Bash rules before granting Admin.** With local Coding tools and a visible machine, turning off inheritance can let a command run even when the parent project denies it. This applies to both native Global Admin and YOLO. Keep inheritance on or add an equivalent local deny before turning it off. Verify with a harmless denied command and an allowed control. YOLO does not copy rules or change inheritance.

**Before turning it on:** Roam hides explicit removals from the sharing list. A private session whose Global access you removed before YOLO tracked it can receive Admin again. Leave YOLO off if that session must stay restricted. YOLO skips visible pre-existing roles and remembers removals and downgrades it observes on tracked grants. Avoid changing roles while YOLO grants or removes access: Roam cannot prevent a simultaneous edit from being overwritten.

Keep a signed-in owner page connected. **New** inherits the applicable **Session defaults**. Turn off **Shared with people here** before creating the session, even in a private project. Check its agent in Global sharing. It should have Admin. A shared session should receive no new role. If a session only has temporary Admin, YOLO waits for that elevation to end before granting access. Agents can use enabled tools to hand work to other projects, edit instructions and defaults, and change sharing. Owner-only operations, disabled tools, machine permissions and policy locks still apply.

The plugin watches sessions and sharing from the owner page. It does not intercept the composer or delay tools. The first message can reach a worker before its grant. If that happens, verify the role and ask the agent to retry. Closing the page does **not** expire existing grants. New sessions can wait for reconnection.

If a grant or cleanup was interrupted and no role is visible, choose **Retry grant** or **Skip this session**. When YOLO is off, **Allow on next activation** clears the interruption without granting access now. Both **Skip this session** and explicit **Remove YOLO access** exclude that session from future grants. Normal switch-off does not.

## Stop and verify before sharing

If you see **Stop failed**, select **Retry stop** before sharing or restarting Roam. Existing Admin access may still work. A failed save pauses new grants on the running server, but a restart can reload the last saved **On** state. If the request never reached the server, only the page that tried to stop knows about the failure.

1. Turn the switch off while connected. Keep the page open until it says **Off**. Avoid editing roles during cleanup. A second person or an open invite blocks activation and triggers a stop when detected. This cannot prevent concurrent sharing or police a disconnected Pi.
2. For **Review needed**, retry failed checks. Use the session link and short ID to distinguish matching names. After a restart or an observation gap, Roam can’t distinguish an identical manual grant. Check Global sharing, then choose **Remove YOLO access** or **Keep as manual**. If the grant changed, YOLO hides Remove so you can adjust it in Global sharing without discarding unrelated permissions.
3. Restore listed archives yourself only when safe, review and remove access, then archive again. Roam hides archived roles and may resume work on restore. The plugin never reopens an archive. If a session is missing, verify what happened before sharing; an inaccessible record can keep the review open.
4. Check other Admins, invite links and changes the agents made. **Off** clears tracked grants only. It does not reverse their work, including access they granted to others. Only then invite anyone, enable another sign-in path or disable the plugin.

For a bundled install, disable Personal YOLO in **Plugins**. Removing it instead lets the next sidebar update reinstall it. For a standalone install, run `pi-roam plugin remove ./pi-roam/plugins/personal-yolo` from the original checkout after cleanup.

The owner-only server object stores the switch and records intent before each role change in a persistent Roam document. It coordinates changes per session across owner pages and verifies the native Global role afterward. Roam does not offer an atomic change spanning the document, invitations and role list.
