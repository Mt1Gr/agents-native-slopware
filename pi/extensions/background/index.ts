import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { choose } from "../../automation/choose.ts";
import { automation } from "../../automation/integration.ts";
import { events, launch, list, panel, registerBackground } from "./background.ts";

export default function background(pi: ExtensionAPI) {
  const shared = automation(pi);
  let context: ExtensionContext;
  let timer: NodeJS.Timeout | undefined;
  let checking: AbortController | undefined;

  function refresh(delay = 0) {
    clearTimeout(timer);
    timer = setTimeout(check, delay).unref();
  }

  async function check() {
    const peer = shared.live;
    if (!peer?.token || !peer.enabled.background) return;
    if (checking) return refresh(500);
    checking = new AbortController();
    const { signal } = checking;
    try {
      const ready = (answering = false) =>
        !signal.aborted &&
        peer === shared.live &&
        !shared.reviewing &&
        !(peer.enabled.schedule && shared.schedule?.busy(answering)) &&
        shared.idle(context);
      if (await events(pi, context, peer, ready, signal)) refresh(1500);
    } catch (error) {
      if (!signal.aborted && peer === shared.live) context.ui.notify(String(error), "warning");
    } finally {
      checking = undefined;
    }
  }

  shared.background = {
    panel: (ctx, peer, id) => panel(ctx, peer, id, shared.schedule),
    launch: (ctx, peer, id, args, signal) => launch(ctx, peer, id, args, signal, shared.schedule),
    changed: refresh,
    disconnected() {
      context.ui.setStatus("background", "Background offline");
    },
  };
  shared.schedule?.register();
  pi.on("session_start", (_, ctx) => {
    context = ctx;
  });
  pi.on("session_shutdown", () => {
    clearTimeout(timer);
    checking?.abort();
  });
  pi.on("before_agent_start", () => checking?.abort());
  // Display worker updates without injecting them into a later, fully privileged turn.
  pi.on("context", (event) => ({
    messages: event.messages.filter((m) => m.role !== "custom" || m.customType !== "background-events"),
  }));
  pi.on("agent_settled", () => refresh());
  registerBackground(pi, shared.current.bind(shared));

  pi.registerCommand("background", {
    description: "Inspect and supervise independent agents, set up or uninstall Background",
    getArgumentCompletions: (prefix) =>
      ["setup", "uninstall"].filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value })),
    async handler(args, ctx) {
      const peer = shared.current(ctx);
      shared.reviewing = true;
      try {
        if (args.trim() === "setup") {
          if (await shared.setup(ctx, "background"))
            ctx.ui.notify("Background connected. Ready to start agents.", "info");
          return;
        }
        if (args.trim() === "uninstall") {
          const rows = await list(peer);
          const active = rows.filter((j) => ["running", "waiting", "queued", "paused"].includes(j.status));
          if (active.length) {
            await choose(
              ctx,
              `Stop or finish background work first in /background:\n${active.map((j) => `${j.name} · ${j.status}`).join("\n")}`,
              ["Back"],
            );
            return;
          }
          const pending = rows.filter((j) => j.status === "scheduled");
          const remove = peer.enabled.schedule ? "Remove Background" : "Remove service";
          const title =
            `${remove}?${peer.enabled.schedule ? " Schedule stays enabled." : ""}\nKeep agent data. ${pending.length} scheduled starts will need review.\n` +
            pending.map((j) => j.name).join("\n");
          if ((await choose(ctx, title, ["Back", remove])) === remove) {
            const last = await shared.uninstall(ctx, "background");
            ctx.ui.notify(`${last ? "Background service" : "Background"} removed. Agent data retained.`, "info");
          }
          return;
        }
        await panel(ctx, peer, args.trim() || undefined, shared.schedule);
      } finally {
        shared.reviewing = false;
        refresh();
      }
    },
  });
}
