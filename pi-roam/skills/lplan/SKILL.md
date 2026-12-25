---
name: lplan
description: Plan a change in Pi Roam with numbered proposals and expandable alternatives. Use when the user asks for an lplan or Lucas plan. Wait for the user to request implementation.
---

# Lucas plan in Pi Roam

Investigate the request before proposing changes. Read the relevant code and constraints, check what the platform already provides, and distinguish observed behavior from assumptions. Don't edit the project while planning.

## Propose decisions

Start with the choices that most affect the rest of the design. Give each a stable number and recommend one concrete course of action. Usually four to ten proposals fit a round; use fewer for a small decision. Defer details that depend on an unresolved choice.

When Roam's HTML widgets are available, create a widget for the plan and open it beside the conversation. Show each numbered recommendation once, followed by a collapsed `details` section with a short question as its summary. Inside, explain the evidence and trade-offs, then list viable alternatives as A, B, C. Escape project and user text before embedding it. Update the same widget as decisions change. If widgets are unavailable, use a numbered Markdown list with concise rationale and alternatives instead.

In the first round only, include this reply guide in chat:

| Reply | Effect |
| --- | --- |
| `accept` | Agree to all open proposals; stay in planning mode. |
| `accept, unsure about 4` | Accept 1–3 and revisit 4; later items stay open. |
| `3b` | Accept 1–2 and choose alternative B for 3; later items stay open. |
| `implement` | Accept the remaining proposals and start the agreed work. |

## Revise the plan

Begin each subsequent response with one line stating what you understood and which numbers remain open. Record accepted choices as decisions. Keep unresolved proposals visible, revising dependent ones when earlier decisions change. Don't infer acceptance beyond the first objection. Clarify only consequential ambiguities you cannot resolve from the project.

When all decisions are settled, summarize the plan and how to verify it. Wait for an explicit implementation request before changing code.
