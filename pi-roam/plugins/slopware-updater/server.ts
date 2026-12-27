import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  type ApplyRecord,
  type Context,
  contribute,
  defineFacet,
  type PluginMarks,
  switchedOff,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { checkout } from "./checkout.ts";
import { Updates } from "./contract.ts";
import { updater } from "./plugin.ts";
import { type Status, updates } from "./service.ts";

// A settled apply can still contain a failed web build, including failures for unrelated plugins.
function delivered(record: ApplyRecord | null, plugin: string) {
  return (
    record?.stopped === null &&
    record.steps.some((step) => step.name === "web" && step.hosts.some((host) => host.kind === "reloaded")) &&
    record.steps.every((step) =>
      step.hosts.every(
        (host) =>
          host.kind !== "failed" &&
          (host.kind !== "reloaded" || !host.failed.some((failure) => failure.plugin === plugin)),
      ),
    )
  );
}

async function reconcile(
  root: string,
  previous: string,
  retry: boolean,
  plugins: ServerRuntime["plugins"],
  marks: () => PluginMarks,
  lastApply: () => ApplyRecord | null,
  ctx: Context,
) {
  const { stdout } = await promisify(execFile)("sh", ["pi-roam/prepare.sh", "update", previous], {
    cwd: root,
    timeout: 180000,
  });
  for (const line of stdout.trim().split("\n")) {
    const [name, changed] = line.split(" ");
    if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) throw Error("Invalid plugin");
    const id = `mtgr.${name}`;
    const folder =
      name === "slopware-updater" ? join(homedir(), ".local/share", id) : join(root, "pi-roam/plugins", name);
    const row = plugins.rows().all.find((row) => row.manifest?.name === id);
    if (row) {
      if (row.verdict.kind !== "chosen" || switchedOff(row.switch) || row.dir !== (await realpath(folder))) continue;
      // A previous fast-forward can leave the running web facet behind the checkout.
      const recheckBundle = name !== "slopware-updater" && (retry || marks().dirty.includes(row.plugin));
      if (changed !== "yes" && !recheckBundle) continue;
      const result = await plugins.recheck({ root: row.root, plugin: row.plugin }, ctx);
      const record = lastApply();
      if (result.kind !== "applied" || record?.seq !== result.seq || !delivered(record, row.plugin)) throw Error(id);
      continue;
    }
    const staged = await plugins.sources.stage(folder, undefined, ctx);
    if (staged.kind !== "staged") throw Error(id);
    const [candidate] = staged.plugins;
    if (staged.plugins.length !== 1 || candidate?.manifest.name !== id) {
      await plugins.sources.discard(staged, ctx);
      throw Error(id);
    }
    const result = await plugins.sources.submit([{ kind: "add", staged, turnOn: [] }], ctx);
    if (
      result.changes[0]?.outcome.kind !== "installed" ||
      result.restartNeeded ||
      result.rollout.kind !== "applied" ||
      !delivered(result.rollout.record, candidate.chordName)
    )
      throw Error(id);
  }
}

export default defineFacet((host) => {
  const root = join(homedir(), ".local/share/agents-native-slopware");
  const service = updates(checkout(root));
  contribute(host, updater.id("poll"), (self) => {
    self.onLive(async (ctx) => {
      while (!ctx.abortSignal?.aborted) {
        await delay(service.delay, undefined, { signal: ctx.abortSignal });
        await service.refresh();
      }
    });
  });
  host.serve(
    Updates,
    (_params, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime);
      const marks = self.follow((observer, ctx) => runtime.value.plugins.marks(observer, ctx));
      const lastApply = self.follow((observer, ctx) => runtime.value.plugins.lastApply(observer, ctx));
      return {
        status: self.follow<Status>(async (observer, ctx) => {
          const notify = (value: Status) =>
            observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
          service.listeners.add(notify);
          return { value: service.status, detach: () => service.listeners.delete(notify) };
        }),
        check: async ({ manual }) => {
          await service.refresh(manual);
          return {};
        },
        apply: async ({ target }, ctx) => {
          await service.apply(target, async (previous, retry) => {
            await reconcile(
              root,
              previous,
              retry,
              runtime.value.plugins,
              () => marks.value,
              () => lastApply.value,
              ctx,
            );
          });
          return {};
        },
      };
    },
    { admit: admitOwner },
  );
});
