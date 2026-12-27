import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { answer, reply } from "./runtime/contact.ts";
import { inventory, summary } from "./runtime/runs.ts";
import { stop } from "./runtime/tmux.ts";
import { taskResult } from "./ui/format.ts";

export const root = (ctx: ExtensionContext) => join(getAgentDir(), "tasks", ctx.sessionManager.getSessionId());
export type UpdateRuns = (runs: ReturnType<typeof inventory>) => void;

export const taskParams = Type.Object({
  prompt: Type.String({ minLength: 1 }),
  name: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,48}$" })),
  context: Type.Optional(Type.Enum(["fresh", "fork"], { type: "string" })),
  resume: Type.Optional(Type.String()),
  cwd: Type.Optional(Type.String()),
  model: Type.Optional(Type.String({ description: "Model ID or provider/model" })),
  thinking: Type.Optional(Type.Enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"], { type: "string" })),
});

const response = <T>(data: T) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }], details: data });

export function registerTools(pi: ExtensionAPI, update: UpdateRuns) {
  pi.registerTool({
    name: "task",
    label: "Task",
    renderResult: taskResult,
    description:
      "Delegate to a detached Pi session. Returns immediately. Questions, updates and results wake this session automatically. Answer questions with task_status. Resume using a previous run id.",
    parameters: taskParams,
    async execute(_, p, signal, _update, ctx) {
      const { startTask } = await import("./launch.ts");
      signal?.throwIfAborted();
      return response(startTask(ctx, p, "parent", update));
    },
  });

  pi.registerTool({
    name: "task_status",
    label: "Task status",
    renderResult: taskResult,
    description:
      "List tasks, stop one, or wait up to 60s. Attention returns early. Answer a child question with action reply, requestId from contact.id and answer (text or {responses:[{id,value}]} for an interview).",
    parameters: Type.Object({
      ids: Type.Optional(Type.Array(Type.String())),
      action: Type.Optional(Type.Enum(["list", "stop", "wait-any", "wait-all", "reply"], { type: "string" })),
      requestId: Type.Optional(Type.String()),
      answer: Type.Optional(answer),
    }),
    async execute(_, { ids, action = "list", requestId, answer }, signal, _update, ctx) {
      const dir = root(ctx);
      const deadline = Date.now() + 60_000;
      let selected = ids;
      for (;;) {
        signal?.throwIfAborted();
        const runs = inventory(dir);
        if (!selected && action.startsWith("wait")) selected = runs.filter((r) => !r.result).map((r) => r.id);
        const found = runs.filter((r) => !selected || selected.includes(r.id));
        if (selected && found.length !== new Set(selected).size) throw Error("Unknown run ID.");
        if (action === "reply") {
          const run = found.find((r) => r.contact?.id === requestId);
          if (!run?.contact || !requestId || !answer) throw Error("Provide a live requestId and answer.");
          reply(run.dir, run.contact, answer);
          return response({ requestId, recorded: true });
        }
        if (action === "stop") {
          if (ids?.length !== 1 || found[0].result) throw Error("Select one active run.");
          stop(found[0]);
          const stopped = inventory(dir).find((r) => r.id === ids[0]);
          if (!stopped) throw Error(`Cannot read stopped task ${ids[0]}.`);
          return response(summary(stopped));
        }
        if (
          action === "list" ||
          Date.now() >= deadline ||
          found.some((r) => r.attention) ||
          found.every((r) => r.result) ||
          (action === "wait-any" && found.some((r) => r.result))
        )
          return response(found.map(summary));
        await sleep(1000, undefined, { signal });
      }
    },
  });
}
