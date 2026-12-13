import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { setTimeout as sleep } from "node:timers/promises";
import { root, startTask, taskParams, type UpdateRuns } from "./launch.ts";
import { inventory, summary } from "./runtime/runs.mjs";
import { stop } from "./runtime/tmux.mjs";
import { taskResult } from "./ui/format.ts";

const response = data => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], details: data });

export function registerTools(pi: ExtensionAPI, update: UpdateRuns) {
  pi.registerTool({
    name: "task", label: "Task", renderResult: taskResult,
    description: "Delegate to a detached Pi session. Returns immediately. Results and stalls wake this session automatically. Use intercom with childId for live communication. Resume using a previous run id.",
    parameters: taskParams,
    async execute(_, p, signal, _update, ctx) {
      signal?.throwIfAborted();
      return response(startTask(ctx, p, "parent", update));
    }
  });

  pi.registerTool({
    name: "task_status", label: "Task status", renderResult: taskResult,
    description: "List tasks, stop a run, or wait up to 60s for any/all selected runs. Attention returns early without killing work.",
    parameters: Type.Object({
      ids: Type.Optional(Type.Array(Type.String())),
      action: Type.Optional(StringEnum(["list","stop","wait-any","wait-all"]))
    }),
    async execute(_, { ids, action = "list" }, signal, _update, ctx) {
      const dir = root(ctx);
      const deadline = Date.now() + 60_000;
      let selected = ids;
      for (;;) {
        signal?.throwIfAborted();
        const runs = inventory(dir);
        if (!selected && action.startsWith("wait")) selected = runs.filter(r => !r.result).map(r => r.id);
        const found = runs.filter(r => !selected || selected.includes(r.id));
        if (selected && found.length !== new Set(selected).size) throw Error("Unknown run ID.");
        if (action === "stop") {
          if (ids?.length !== 1 || found[0].result) throw Error("Select one active run.");
          stop(found[0]);
          return response(summary(inventory(dir).find(r => r.id === ids[0])));
        }
        if (action === "list" || Date.now() >= deadline || found.some(r => r.attention) ||
            found.every(r => r.result) || (action === "wait-any" && found.some(r => r.result)))
          return response(found.map(summary));
        await sleep(1000, undefined, { signal });
      }
    }
  });
}
