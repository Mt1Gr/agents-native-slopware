import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text } from "@earendil-works/pi-tui";
import { clean } from "./ui/format.ts";
import { root, startTask, type UpdateRuns } from "./launch.ts";
import { inventory } from "./runtime/runs.ts";
import { steer } from "./runtime/steering.ts";
import { registerSupervisor } from "./supervisor.ts";
import { registerTools } from "./tools.ts";
import { taskPanel } from "./ui/panel.ts";
import { taskStatus } from "./runtime/status.ts";
import { usesProgramStatus } from "../../program-status.ts";

export default function subagents(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN) return;
  let panel: ReturnType<typeof taskPanel> | undefined;
  let report: UpdateRuns | undefined;
  const update: UpdateRuns = runs => {
    panel?.update(runs);
    report?.(runs);
  };

  registerTools(pi, update);
  registerSupervisor(pi, update);

  const open = new WeakSet<object>();
  pi.registerMessageRenderer<{preview?:string}>("pi-tasks", (msg, options, theme) => {
    if (options.expanded) open.delete(msg);
    if (options.expanded || !msg.details?.preview || typeof msg.content !== "string") return undefined;
    const preview = msg.details.preview;
    const content = msg.content;
    const text = new Text("", options.outputPad, 0);
    function update() {
      const expanded = open.has(msg);
      text.setText(theme.fg("accent", expanded ? "▾ Tasks  " : "▸ Tasks  ") + preview + (expanded ? "\n" + clean(content) : ""));
    }
    update();
    return new MouseRegion(text, event => {
      if (event.type === "press" && event.button === "left" && event.y === 0) return {handled:true};
      if (event.type !== "click" || event.button !== "left") return;
      if (!open.delete(msg)) open.add(msg);
      update();
      return {handled:true, render:true};
    });
  });
  pi.registerCommand("tasks", {
    description: "Inspect this session’s live and saved tasks",
    handler: async (_, ctx) => {
      if (!panel) return;
      panel.update(inventory(root(ctx)));
      await panel.open();
    },
  });
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode === "tui" && usesProgramStatus()) report = taskStatus();
    if (ctx.mode === "tui") panel = taskPanel(ctx, async (run, prompt) => {
      if (run.result) {
        const resumed = startTask(ctx, { resume: run.id, prompt }, "user", update);
        if (resumed.state === "failed") throw Error(resumed.text || "Resume failed.");
        return resumed.id;
      }
      await steer(run.dir, prompt);
      return run.id;
    });
  });
  pi.on("session_shutdown", () => {
    report?.([]);
    report = undefined;
    panel?.dispose();
    panel = undefined;
  });
}
