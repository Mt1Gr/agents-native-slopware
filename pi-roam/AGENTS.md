# Contributing to Pi Roam additions

Build optional, opinionated improvements to stock Pi Roam. A reader should be able to adopt one improvement without adopting the author's environment. This is not a personal setup mirror, backup tool, or fork of Pi Roam.

## Choose the smallest useful addition

- Existing setting solves the problem? Write a recipe in `config/`. Explain the stock behavior, why you prefer the change, who it affects, and how to verify and undo it. Show only the relevant settings, not a whole profile.
- A reusable request belongs in `prompts/`. A procedure requiring judgment, references, or scripts belongs in `skills/<name>/SKILL.md`. Classify by what the skill manages, not which agent runs it.
- New behavior requiring code belongs in `plugins/<name>/`. Keep kind definitions with the plugin. A thing is a live instance, not plugin source. Do not commit instance dumps, credentials, or machine-specific state.

## Work in the checkout

Writing a recipe or plugin is not permission to change a running Pi. Do not apply settings, install plugins, or restart a server unless requested. Keep personal, device, and Pi-wide effects distinct; never silently promote a personal shortcut to a shared default.

Check the installed Pi Roam docs for the affected feature. For plugins, start with `pi:pi-roam` and `pi:writing-plugins`. Prefer supported interfaces over editing installed source or private stores. Do not assume Pi TUI extension APIs or packaging work in Roam.

## Before handing back

Update the relevant README so people can find the addition. Check links and examples, test changed behavior where possible, and say what remains unverified. For packaging changes, check the impact on the existing Pi TUI bundle. Do not advertise a Roam install command until tested from a clean checkout.
