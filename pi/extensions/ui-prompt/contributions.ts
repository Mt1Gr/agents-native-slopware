import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Contribution } from "../../tui/prompt.ts";
import type { TasksContribution } from "../subagents/ui/panel.ts";

export function contributions(
  pi: ExtensionAPI,
  editor: NonNullable<ReturnType<ExtensionUIContext["getEditorComponent"]>>,
) {
  const parts: { tasks?: TasksContribution } = {};
  const dispose = pi.events.on("slopware:tasks", (data) => {
    const part = data as Contribution<TasksContribution> | undefined;
    if (part) part.editor = editor;
    parts.tasks = part?.value;
  });
  pi.events.emit("slopware:prompt-ready", undefined);
  return { parts, dispose };
}
