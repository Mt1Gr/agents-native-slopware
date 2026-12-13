import { getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventory, summary } from "./runtime/runs.mjs";
import { launch } from "./runtime/tmux.mjs";

const bridge = fileURLToPath(new URL("./bridge.ts", import.meta.url));
export const root = (ctx: ExtensionContext) => join(getAgentDir(), "tasks", ctx.sessionManager.getSessionId());

export const taskParams = Type.Object({
  prompt: Type.String({ minLength: 1 }),
  name: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,48}$" })),
  context: Type.Optional(StringEnum(["fresh", "fork"])),
  resume: Type.Optional(Type.String()),
  cwd: Type.Optional(Type.String()),
  model: Type.Optional(Type.String({ description: "Model ID or provider/model" })),
  thinking: Type.Optional(StringEnum(["off","minimal","low","medium","high","xhigh","max"]))
});

export type UpdateRuns = (runs: ReturnType<typeof inventory>) => void;

export function startTask(ctx: ExtensionContext, p: Static<typeof taskParams>, author: "parent" | "user", update: UpdateRuns) {
  if (!ctx.sessionManager.getSessionFile()) throw Error("Tasks require a persistent parent session.");
  const dir = root(ctx);
  const runs = inventory(dir);
  const live = runs.filter(r => !r.result);
  if (live.length >= 4) throw Error("Four tasks active; wait for a slot.");
  const prior = runs.find(r => r.id === p.resume);
  if (p.resume !== undefined && (!prior?.result || !prior.pulse?.file || !existsSync(prior.pulse.file)))
    throw Error("Resume requires a finished run with a saved session.");
  if (prior && (p.context || p.cwd)) throw Error("Resume uses the saved context and cwd.");
  const resume = prior?.pulse.file;
  if (resume && live.some(r => r.resume === resume || r.pulse?.file === resume))
    throw Error("Session already running.");
  const fork = p.context === "fork" ? ctx.sessionManager.getSessionFile() : undefined;
  if (p.context === "fork" && (!fork || !existsSync(fork))) throw Error("Fork requires a saved parent.");
  const model = p.model ?? prior?.pulse?.model ?? prior?.model ?? (ctx.model && ctx.model.provider + "/" + ctx.model.id);
  if (!model || model.startsWith("-")) throw Error("Specify a model.");
  if (p.model && !ctx.modelRegistry.getAll().some(m => m.id === model || m.provider + "/" + m.id === model))
    throw Error("Unknown model. Use an exact model ID or provider/model.");
  const id = launch(dir, {
    name: p.name ?? prior?.name ?? "task", prompt: p.prompt, author, model,
    thinking: p.thinking ?? prior?.thinking ?? ctx.thinkingLevel ?? "off",
    cwd: prior?.cwd ?? resolve(ctx.cwd, p.cwd ?? "."), agentDir: getAgentDir(), fork, resume
  }, bridge);
  const updated = inventory(dir);
  update(updated);
  return summary(updated.find(r => r.id === id));
}
