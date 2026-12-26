import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { allow, constant, type Context, contribute, defineFacet, deny, invalid, type Reference, type SessionId } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer, MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { Worktrees } from "./contract.ts";
import { type Scope, service } from "./service.ts";
import { worktrees } from "./plugin.ts";
import type { Run } from "./types.ts";

async function connect(things: Reference<typeof Things>, keep: MachineKeep, { workspace, machine, caller }: Scope, ctx: Context) {
  checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, ctx));
  const host = await reachMachine(things, keep, workspace, machine, ctx);
  if (!host || host.platform !== "posix") throw Error("Worktrees needs a connected POSIX machine");
  const run: Run = async (cwd, argv, timeout = 30000) => {
    let stdout = "";
    let stderr = "";
    const result = await host.env.exec(argv, {
      cwd, timeout, env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      onOutput: (text, _, info) => {
        if (info.stream === "stdout") stdout += text;
        else stderr += text;
      },
    }, ctx);
    if (!result.ok || result.value.exitCode !== 0) throw Error(stderr.trim().slice(0, 500) || `${argv[0]} failed in ${cwd}`);
    return stdout;
  };
  return { home: host.home, run };
}

export default defineFacet(host => {
  let store: ReturnType<typeof service> | undefined;
  function get(home: string) {
    store ??= service(join(home, ".pi-roam", "worktrees-state"));
    return store;
  }
  let backgroundFor: (scope: Scope) => Run;
  contribute(host, worktrees.id("cleanup"), self => {
    const runtime = self.registry(ServerRuntime);
    const things = self.get(Things, {});
    const keep = self.registry(MachineConnections);
    self.onLive(async ctx => {
      backgroundFor = scope => async (...args) => (await connect(things, keep.value, scope, ctx)).run(...args);
      while (!ctx.abortSignal?.aborted) {
        await get(runtime.value.home).sweep(scope => connect(things, keep.value, scope, ctx));
        await delay(86400000, undefined, { signal: ctx.abortSignal });
      }
    });
  });
  host.serve(Worktrees, (params, principal, _, self) => {
    const things = self.get(Things, {});
    const keep = self.registry(MachineConnections);
    const runtime = self.registry(ServerRuntime);
    const scope = { ...params, caller: callerOfPrincipal(principal) };
    return { async request(input, ctx) {
      const target = await connect(things, keep.value, scope, ctx);
      const isActive = async (task: string) => {
        const [facts] = await things.factsOf({ rows: [task as SessionId] }, ctx);
        // The session's busy count includes subagents even when the main conversation is idle.
        const summary = facts?.summary as SessionSummary | null | undefined;
        return (summary?.busy ?? 0) > 0;
      };
      try {
        return { json: JSON.stringify(await get(runtime.value.home).request(scope, target, backgroundFor(scope), input, isActive)) };
      } catch (error) {
        throw invalid("args", error instanceof Error ? error.message : "Worktree operation failed");
      }
    } };
  }, { admit: (_, principal) => constant(callerOfPrincipal(principal).kind === "server" ? deny("Session or person required") : allow({})) });
});
