import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { connection, type Capability, type Peer } from "./connection.ts";
import { socketPath, unit } from "./protocol.mjs";

export const options = {
  name: Type.Optional(Type.String({ maxLength: 80 })),
  model: Type.Optional(Type.String({ description: "Requested provider/model. The user chooses the final model." })),
  edits: Type.Optional(Type.Boolean({ description: "Request an isolated Git worktree for changes" })),
  commands: Type.Optional(
    Type.Array(Type.String(), { description: "Exact trusted shell commands to request approval for in the worktree" }),
  ),
};
export const backgroundOptions = Type.Object(options, {
  description: "Set this object only for an independent background assignment. Omit for a session reminder.",
});

type Listener = { changed(): void; disconnected(): void };
export type Timing = { when(input: string, zone: string): number; display(at: number, zone: string): string };
type Schedule = Listener & Timing & { register(): void; busy(answering: boolean): boolean };
type Background = Listener & {
  panel(ctx: ExtensionContext, peer: Peer, id: string): Promise<void>;
  launch(
    ctx: ExtensionContext,
    peer: Peer,
    id: string,
    args: Static<typeof backgroundOptions> & {
      prompt: string;
      at: number;
      zone: string;
      exact?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<{ content: { type: "text"; text: string }[]; details: object }>;
};

// Pi can load each extension with its own module cache. Discover the other
// extension on this runner's synchronous bus, not through a process singleton.
export function automation(pi: ExtensionAPI) {
  const channel = "pi-automation:session";
  const lookup: { shared?: Shared } = {};
  pi.events.emit(channel, lookup);
  if (lookup.shared) return lookup.shared;
  const shared = new Shared();
  pi.events.on(channel, (query) => {
    if (query && typeof query === "object") Object.assign(query, { shared });
  });
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode === "tui" && (existsSync(socketPath) || existsSync(unit))) shared.current(ctx);
  });
  pi.on("session_shutdown", () => shared.close());
  pi.on("ui_prompt_start", () => {
    shared.dialogs++;
  });
  pi.on("ui_prompt_end", () => {
    shared.dialogs--;
  });
  return shared;
}

class Shared {
  schedule?: Schedule;
  background?: Background;
  live?: Peer;
  dialogs = 0;
  reviewing = false;
  private editorFocused = () => false;

  idle(ctx: ExtensionContext) {
    return (
      !this.dialogs && ctx.isIdle() && !ctx.hasPendingMessages() && !ctx.ui.getEditorText() && this.editorFocused()
    );
  }

  current(ctx?: ExtensionContext) {
    if (this.live) return this.live;
    if (ctx?.mode !== "tui") throw Error("Open an interactive Pi session to use automation.");
    // Native selectors such as /model take focus without emitting ui_prompt_start.
    ctx.ui.setWidget("automation-focus", (tui) => {
      this.editorFocused = () => {
        if (!("getFocusedComponent" in tui) || typeof tui.getFocusedComponent !== "function") return false;
        const focus: unknown = tui.getFocusedComponent();
        return !!focus && typeof focus === "object" && "getText" in focus && "setText" in focus && "onSubmit" in focus;
      };
      return { render: () => [], invalidate() {} };
    });
    this.live = connection(
      ctx,
      () => {
        if (this.live?.enabled.schedule) this.schedule?.changed();
        else if (this.schedule) ctx.ui.setStatus("schedule", undefined);
        if (this.live?.enabled.background) this.background?.changed();
        else if (this.background) ctx.ui.setStatus("background", undefined);
      },
      () => {
        if (this.live?.enabled.schedule) this.schedule?.disconnected();
        if (this.live?.enabled.background) this.background?.disconnected();
      },
    );
    return this.live;
  }

  close() {
    this.live?.close();
    this.live = undefined;
    this.dialogs = 0;
    this.reviewing = false;
    this.editorFocused = () => false;
  }

  async setup(ctx: ExtensionContext, capability: Capability) {
    const { setup } = await import("./setup.ts");
    if (!(await setup(ctx, capability, !!this.schedule && !!this.background))) return false;
    const peer = this.current(ctx);
    for (let i = 0; i < 50 && !peer.token; i++) {
      peer.start();
      await sleep(100);
    }
    await peer.capabilities();
    await peer.requireEnabled(capability);
    return true;
  }

  async uninstall(ctx: ExtensionContext, capability: Capability) {
    const { uninstall } = await import("./setup.ts");
    const peer = this.current(ctx);
    const last = await uninstall(peer, capability);
    if (last) this.close();
    else await peer.capabilities();
    ctx.ui.setStatus(capability, undefined);
    return last;
  }
}
