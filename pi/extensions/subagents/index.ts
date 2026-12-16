import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text } from "@earendil-works/pi-tui";
import { clean } from "./ui/format.ts";
import { inventory } from "./runtime/runs.ts";
import { registerSupervisor } from "./supervisor.ts";
import { registerTools, root, type UpdateRuns } from "./tools.ts";
import type { taskPanel } from "./ui/panel.ts";
import { taskStatus } from "./runtime/status.ts";
import { usesProgramStatus } from "../../program-status.ts";

export default function subagents(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN) return;
  let session: ExtensionContext | undefined;
  let panel: ReturnType<typeof taskPanel> | undefined;
  let report: UpdateRuns | undefined;
  const update: UpdateRuns = runs => {
    if (panel) panel.update(runs);
    else if (session && runs.length) {
      const ctx = session;
      void getPanel(ctx).then(view => view?.update(runs)).catch(error => ctx.ui.notify(String(error), "error"));
    }
    report?.(runs);
  };

  const supervise = registerSupervisor(pi, update);
  registerTools(pi, runs => {
    supervise();
    update(runs);
  });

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
      if (!session) return;
      const view = await getPanel(session);
      view?.update(inventory(root(ctx)));
      await view?.open();
    },
  });
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    session = ctx;
    // Reserve the panel's empty row so the first task never moves a draft.
    ctx.ui.setWidget("pi-tasks", () => ({
      render: width => width < 8 ? [] : [""], invalidate() {},
    }), { placement: "belowEditor" });
    if (usesProgramStatus()) report = taskStatus();
  });
  async function getPanel(ctx: ExtensionContext) {
    const { taskPanel } = await import("./ui/panel.ts");
    if (session !== ctx) return;
    return panel ??= taskPanel(ctx, async (run, prompt) => {
      if (run.result) {
        const { startTask } = await import("./launch.ts");
        const resumed = startTask(ctx, { resume: run.id, prompt }, "user", update);
        if (resumed.state === "failed") throw Error(resumed.text || "Resume failed.");
        return resumed.id;
      }
      const { steer } = await import("./runtime/steering.ts");
      await steer(run.dir, prompt);
      return run.id;
    });
  }
  pi.on("session_shutdown", () => {
    report?.([]);
    report = undefined;
    if (panel) panel.dispose();
    else session?.ui.setWidget("pi-tasks", undefined);
    panel = undefined;
    session = undefined;
  });
}
