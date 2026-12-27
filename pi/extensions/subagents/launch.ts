import { getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Static } from "typebox";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventory, savedSession, summary } from "./runtime/runs.ts";
import { launch } from "./runtime/tmux.ts";
import { root, type taskParams, type UpdateRuns } from "./tools.ts";

const bridge = fileURLToPath(new URL("./bridge.ts", import.meta.url));

export function startTask(
  ctx: ExtensionContext,
  p: Static<typeof taskParams>,
  author: "parent" | "user",
  update: UpdateRuns,
) {
  if (!ctx.sessionManager.getSessionFile()) throw Error("Tasks require a persistent parent session.");
  const dir = root(ctx);
  const runs = inventory(dir);
  const live = runs.filter((r) => !r.result);
  if (live.length >= 8) throw Error("Eight tasks active; wait for a slot.");
  const prior = runs.find((r) => r.id === p.resume);
  const resume = prior && savedSession(prior);
  if (p.resume !== undefined && (!prior?.result || !resume))
    throw Error("Resume requires a finished run with a saved session.");
  if (prior && (p.context || p.cwd)) throw Error("Resume uses the saved context and cwd.");
  if (resume && live.some((r) => r.resume === resume || r.pulse?.file === resume))
    throw Error("Session already running.");
  const fork = p.context === "fork" ? ctx.sessionManager.getSessionFile() : undefined;
  if (p.context === "fork" && (!fork || !existsSync(fork))) throw Error("Fork requires a saved parent.");
  const model =
    p.model ?? prior?.pulse?.model ?? prior?.model ?? (ctx.model && ctx.model.provider + "/" + ctx.model.id);
  if (!model || model.startsWith("-")) throw Error("Specify a model.");
  if (p.model && !ctx.modelRegistry.getAll().some((m) => m.id === model || m.provider + "/" + m.id === model))
    throw Error("Unknown model. Use an exact model ID or provider/model.");
  const id = launch(
    dir,
    {
      name: p.name ?? prior?.name ?? "task",
      prompt: p.prompt,
      author,
      model,
      thinking: p.thinking ?? prior?.thinking ?? ctx.thinkingLevel ?? "off",
      cwd: prior?.cwd ?? resolve(ctx.cwd, p.cwd ?? "."),
      agentDir: getAgentDir(),
      fork,
      resume,
    },
    bridge,
  );
  const updated = inventory(dir);
  update(updated);
  const started = updated.find((r) => r.id === id);
  if (!started) throw Error(`Cannot read launched task ${id}.`);
  return summary(started);
}
