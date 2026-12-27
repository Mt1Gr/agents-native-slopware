---
name: designing-pi-tui
description: Designs and refines Pi coding agent extension TUIs, combining Amp's UX craftsmanship with Pi's simplicity. Use when creating, modifying or reviewing user-facing Pi interfaces, including widgets, overlays, pickers, tool renderers, transcript layouts, footers and editor interactions. Skip backend-only work.
---

# Designing Pi TUI

Draw heavily from Amp TUI's exceptional UX, interaction design and visual craftsmanship. Preserve Pi's simplicity, restraint and native conventions.

Make the common path obvious, keep secondary complexity accessible and introduce as little interface as necessary. The result should feel unmistakably Pi.

We usually run Pi in a full-screen terminal. Design for that layout first.

## Check Pi’s implementation guidance

Before implementing or reviewing a Pi TUI, read `node_modules/@earendil-works/pi-coding-agent/docs/tui.md` from the repository root. If it’s missing, open the [upstream guide](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/tui.md) at the `v<version>` tag matching `@earendil-works/pi-coding-agent` in `pi/package.json` under `devDependencies`.

Before proposing or making a change, trace the component’s output to what the user sees. Check whether another extension wraps, replaces, groups or hides it. For tool output, inspect `pi/extensions/ui-transcript/` and verify the change in the affected transcript view.

Use this skill for design decisions and Pi’s guide for component behavior. Start with `ctx.ui` methods. If you need a custom component, inspect the closest example in the same package’s `examples/extensions/`, such as `preset.ts` for selectors or `overlay-qa-tests.ts` for overlays.

Consult the relevant bundled reference as needed:

- For component APIs, focus propagation and mouse handling, see `node_modules/@earendil-works/pi-tui/README.md`.
- For tool renderers and shortcut hints, see “Custom Rendering” in `pi-coding-agent/docs/extensions.md`.
- In the same `docs/` directory, use `keybindings.md` for action IDs and remapping, `themes.md` for semantic color roles and `terminal-setup.md` to diagnose terminal-specific input or display issues.

## Study precedents

Before migrating or refactoring an existing UI, capture the affected states and interactions in real Pi so you can repeat them after the change.

For substantial new designs and redesigns, inspect the actual Amp TUI whenever available. Find the closest analogous interaction. Do not design from memory alone.

- Launch Amp in an isolated tmux session, interact with the relevant feature and capture its rendered output, including ANSI styling.
- Study geometry, spacing, typography, visual hierarchy, selection and information density.
- Study the entire interaction: invocation, focus, navigation, feedback, confirmation, cancellation and return to the previous context.
- When direct inspection is unavailable, use official recordings, screenshots and documentation. Distinguish observed behavior from inference.

Inspect equivalent native Pi components, their implementation and surrounding interfaces. Understand Pi's rendering primitives, theme tokens, keybindings and interaction conventions.

Borrow the reasoning behind Amp's design decisions. Express it through Pi's visual language. Where conventions conflict, favor Pi.

For incremental changes with established precedents, inspect the relevant local implementation and proceed directly.

## Design with restraint

- Reduce developer cognitive load with a clear visual hierarchy. Judge readability across the whole transcript: developers should spot the answer, failures and decisions without scanning every routine tool call.
- Respect terminal real estate. Every permanent row, label, border and indicator should earn its place.
- Reveal complexity progressively. Keep routine activity compact, details accessible and actionable failures visible.
- Use alignment, spacing, indentation and grouping intentionally. Prefer structure over decoration.
- Preserve context, chronology and spatial stability. Avoid unnecessary scrolling, layout jumps and focus changes.
- Make keyboard interactions predictable and shortcuts discoverable. Reuse established interactions before introducing new ones.
- Use Pi's native components and semantic theme colors. Avoid hardcoded palettes and unnecessary custom rendering. Preserve intentional blending of theme colors when it helps routine activity recede while keeping it legible and warnings and errors distinct.
- Consider how the extension coexists with other extensions. A collection of individually polished features can still produce a cluttered interface.

Before adding another element, ask whether removing or simplifying something would solve the same problem.

## Explore design directions

For substantial new surfaces or meaningful changes to composition, hierarchy or interaction, present three distinct design directions before committing to an implementation.

- Ground at least one direction in an observed Amp precedent when one exists.
- Explore genuinely different layouts, densities or interaction models. Cosmetic variations alone do not count.
- Compare designs using the same realistic content, terminal dimensions and Pi theme. Prefer representative user sessions when available.
- Use interactive HTML mockups for exploration. Respect terminal cell geometry, actual Pi colors and achievable rendering constraints.
- Explain the trade-offs briefly, recommend the strongest direction and let the user choose.

Refine within the selected direction when useful. Preserve decisions already made.

Apply established patterns and straightforward fixes autonomously. When the user requests autonomous implementation, evaluate alternatives independently and proceed with the strongest one.

## Verify in real Pi

Run the implemented extension inside the actual Pi TUI. Exercise it in the context of realistic work.

Inspect relevant states and constraints:

- Dark and light themes.
- Narrow and wide terminals, resizing, long content and overflow.
- Empty, loading, active, completed and error states.
- Navigation, selection, focus, scrolling, expansion and dismissal.
- Interaction with surrounding Pi components and other extensions.

Check for visual noise, wasted space, clipping, flicker, unstable layouts and unnecessary interaction steps. Compare the result against the selected design and native Pi conventions. Iterate until it holds up in use.

## Include a full-screen terminal preview

For each new or changed UI component, run Pi in a terminal that fills the screen and include an uncropped screenshot of the entire terminal in the final reply. Show the component with realistic content and the surrounding Pi interface so reviewers can judge its size, placement and readability. Use close-ups only as supplements.

## Show the finished experience

Before shipping, provide both real screenshots and recordings captured from the working Pi TUI.

- For migrations and refactors, show labeled Before and After screenshots side by side using the same content, terminal dimensions and theme. If behavior changed, show the same input sequence in both recordings.
- Screenshots should show the finished interface and relevant visual states.
- Recordings should demonstrate the actual interaction flow during representative work.
- Inspect every screenshot and watch every recording before presenting them. Fix deficiencies and recapture.

HTML mockups, reconstructed terminal output, ANSI snapshots and passing tests cannot substitute for final visual proof.

If real visual verification is blocked, state what remains unverified. Do not present the implementation as visually verified or ready to ship.
