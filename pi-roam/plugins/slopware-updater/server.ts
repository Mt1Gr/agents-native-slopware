import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ApplyRecord, defineFacet, switchedOff } from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { checkout } from "./checkout.ts";
import { Updates } from "./contract.ts";

// A settled apply can still contain a failed web build, including failures for unrelated plugins.
function delivered(record: ApplyRecord | null, plugin: string) {
  return record?.stopped === null && record.steps.some(step => step.name === "web" &&
    step.hosts.some(host => host.kind === "reloaded" && !host.failed.some(failure => failure.plugin === plugin)));
}

export default defineFacet((host) => {
  const root = join(homedir(), ".local/share/agents-native-slopware");
  const repo = checkout(root);
  const folder = join(root, "pi-roam/plugins/skill-picker");
  host.serve(Updates, (_params, _principal, _admitted, self) => {
    const runtime = self.registry(ServerRuntime);
    const lastApply = self.follow((observer, ctx) => runtime.value.plugins.lastApply(observer, ctx));
    return {
      check: () => repo.check(),
      apply: async ({ target }, ctx) => {
        if (!await repo.apply(target)) return { ok: false, merged: false };
        const { plugins } = runtime.value;
        const picker = plugins.rows().all.find(row => row.manifest?.name === "mtgr.skill-picker");
        try {
          if (picker) {
            // Never apply another source's edits or change the owner's switches.
            if (switchedOff(picker.switch) || picker.dir !== await realpath(folder)) return { ok: true, merged: true };
            const result = await plugins.recheck({ root: picker.root, plugin: picker.plugin }, ctx);
            const record = lastApply.value;
            const ok = result.kind === "applied" && record?.seq === result.seq && delivered(record, picker.plugin);
            return { ok, merged: true };
          }
          const staged = await plugins.sources.stage(folder, undefined, ctx);
          if (staged.kind !== "staged") return { ok: false, merged: true };
          const [candidate] = staged.plugins;
          if (staged.plugins.length !== 1 || candidate?.manifest.name !== "mtgr.skill-picker") {
            await plugins.sources.discard(staged, ctx);
            return { ok: false, merged: true };
          }
          const result = await plugins.sources.submit([{ kind: "add", staged, turnOn: [] }], ctx);
          const ok = result.changes[0]?.outcome.kind === "installed" && !result.restartNeeded &&
            result.rollout.kind === "applied" && delivered(result.rollout.record, candidate.chordName);
          return { ok, merged: true };
        } catch { return { ok: false, merged: true }; }
      },
    };
  }, { admit: admitOwner });
});
