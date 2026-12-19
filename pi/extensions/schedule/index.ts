import { createHash } from "node:crypto";
import type { ExtensionAPI, ExtensionContext, SessionMessageEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { git, identity, transcriptMatches, type Job } from "../../automation/connection.ts";
import { automation, backgroundOptions } from "../../automation/integration.ts";
import { choose } from "../../automation/choose.ts";
import type { schedulesPanel } from "./panel.ts";
import { display, when } from "./time.mjs";

const due = (job: Job) => job.status === "due" || job.status === "waiting";
const ref = (job: Job) => ({ key: job.key, revision: job.revision });
const receipt = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });

function anchor(ctx: ExtensionContext) {
  return ctx.sessionManager.getBranch().findLast(entry =>
    ["message", "custom_message", "branch_summary", "compaction", "context_edit"].includes(entry.type))?.id;
}

function matchesPrompt(message: SessionMessageEntry["message"] | undefined, marker: string) {
  return message?.role === "user" && (typeof message.content === "string" ? message.content === marker :
    message.content.some(c => c.type === "text" && c.text === marker));
}

function summary(job: Job, details = false) {
  const session = details ? `${job.cwd}\nSession ${job.session}` : `Session ${job.session.slice(-6)}`;
  return `${job.prompt}\n${display(job.at, job.zone)} · ${job.exact ? "Exact minute" : "Flexible"}` +
    `\n${session} · Local changes: ${job.dependsOnCodeChanges ? "Yes" : "No"}`;
}

export default function schedule(pi: ExtensionAPI) {
  const shared = automation(pi);
  const current = shared.current.bind(shared);
  let context: ExtensionContext;
  let refreshing = false, pending = false;
  let panel: ReturnType<typeof schedulesPanel> | undefined;
  let inspecting: { job: Job; controller: AbortController } | undefined;
  let refreshTimer: NodeJS.Timeout | undefined;
  let active: { key: string; attempt: string; revision: number; timer: NodeJS.Timeout; marker: string } | undefined;
  const created = new Map<string, string>();
  const offered = new Set<string>();
  function warn(error: unknown) {
    // Closing the socket on reload rejects pending requests after Pi retires this context.
    if (shared.live) context.ui.notify(String(error), "warning");
  }
  const idle = () => !active && shared.idle(context);

  function refresh(delay = 0) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => check().catch(warn), delay).unref();
  }

  pi.on("session_start", (_, ctx) => { context = ctx; });
  shared.schedule = {
    when, display, register: () => register(),
    busy: () => !!(pending || refreshing || active || inspecting),
    changed: refresh,
    disconnected() {
      inspecting?.controller.abort();
      offered.clear();
      if (active) warn("Scheduled turn disconnected. Check /schedules before retrying.");
      clearTimeout(active?.timer);
      active = undefined;
      context.ui.setStatus("schedule", "Schedule offline");
    },
  };
  pi.on("session_shutdown", () => {
    inspecting?.controller.abort();
    pending = false;
    clearTimeout(refreshTimer);
    clearTimeout(active?.timer);
    active = undefined;
    offered.clear();
    created.clear();
  });
  // Background may be discovered after Schedule. Re-register with its optional parameter.
  const register = () => pi.registerTool({
    name: "schedule", label: "Schedule", executionMode: "sequential",
    description: "Schedule one future prompt to resume this session." +
      (shared.background ? " For independent work after Pi closes, set background and include a self-contained goal, context and constraints." : "") +
      " Shipping requires interactive approval. A message starting with [Scheduled ...] is already due: execute it directly.",
    parameters: Type.Object({
      prompt: Type.String({ description: "Instruction to carry out when due, without scheduling language", maxLength: 3600 }),
      when: Type.String({ description: "Local HH:mm, tomorrow HH:mm, YYYY-MM-DD HH:mm or in N minutes" }),
      zone: Type.Optional(Type.String({ description: "IANA time zone, defaults to local" })),
      exact: Type.Optional(Type.Boolean({ description: "Only if the user requires this exact minute" })),
      ...(shared.background ? { background: Type.Optional(backgroundOptions) } : {}),
      dependsOnCodeChanges: Type.Optional(Type.Boolean({ description: "True if editing or depending on local changes, or unsure" })),
    }, { additionalProperties: false }),
    async execute(callId, args, signal, _update, ctx) {
      const peer = current(ctx);
      signal?.throwIfAborted();
      if (!peer.token && peer.handshake) {
        // Escape cancels this caller, not the shared connection.
        const { promise, resolve } = Promise.withResolvers<void>();
        const cancel = () => resolve();
        signal?.addEventListener("abort", cancel);
        try { await Promise.race([peer.handshake, promise]); }
        finally { signal?.removeEventListener("abort", cancel); }
        signal?.throwIfAborted();
      }
      await peer.requireEnabled("schedule");
      const zone = args.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      const at = when(args.when, zone);
      if (args.background) {
        if (!shared.background) throw Error("Load Background to schedule an independent agent.");
        return shared.background.launch(ctx, peer, callId, { ...args.background, prompt: args.prompt, zone, at, exact: args.exact }, signal);
      }
      if (!ctx.sessionManager.getSessionFile()) throw Error("Session reminders need a saved Pi session");
      const user = ctx.sessionManager.getBranch().findLast(e => e.type === "message" && e.message.role === "user");
      const content = user?.type === "message" && user.message.role === "user" ? user.message.content : "";
      const request = typeof content === "string" ? content : content.map(c => c.type === "text" ? c.text : "").join(" ");
      const plan = { session: peer.owner.session, prompt: args.prompt.trim(), zone, at, exact: args.exact ?? false,
        shipping: false, commit: null as string | null, dependsOnCodeChanges: args.dependsOnCodeChanges ?? true };
      let choice;
      do {
        if (!plan.prompt || /[\x00-\x08\x0b-\x1f\x7f]/.test(plan.prompt)) throw new Error("Provide a plain-text instruction.");
        if (!plan.shipping && /\b(ship(?:ping)?|push(?:ing)?|publish(?:ing)?|deploy(?:ing|ment)?|merg(?:e|ing)|releas(?:e|ing))\b/i.test(`${request} ${plan.prompt}`)) {
          plan.shipping = true;
          plan.commit = git(ctx.cwd, "rev-parse", "--verify", "HEAD");
          const destination = await ctx.ui.input(`Ship ${plan.commit} to which destination?`, "Remote and ref, or release destination", { signal });
          if (!destination?.trim()) return receipt("Cancelled. Nothing scheduled.");
          plan.prompt += `\nOnly ship commit ${plan.commit} to ${destination}. Check the destination first. Stop and ask if the target changed or the outcome is unclear.`;
        }
        const dependency = `Uses local changes: ${plan.dependsOnCodeChanges ? "Yes" : "No"}`;
        const timing = `Timing: ${plan.exact ? "Exact minute" : "Flexible"}`;
        const title = `${plan.prompt}\n${display(at, zone)} · Session ${plan.session.slice(-6)}`;
        choice = await choose(ctx, title, ["Ask when due", ...(plan.shipping ? [] : ["Run if idle"]),
          dependency, timing, ...(plan.shipping ? [] : ["Edit prompt"]), "Cancel"], signal);
        if (choice === "Edit prompt") {
          const edited = await ctx.ui.editor("Instruction to schedule", plan.prompt);
          if (!edited?.trim()) return receipt("Cancelled. Nothing scheduled.");
          plan.prompt = edited.trim();
        } else if (choice === dependency) plan.dependsOnCodeChanges = !plan.dependsOnCodeChanges;
        else if (choice === timing) plan.exact = !plan.exact;
        else break;
      } while (true);
      if (!choice || choice === "Cancel") return receipt("Cancelled. Nothing scheduled.");
      signal?.throwIfAborted();
      if (plan.dependsOnCodeChanges && !peer.sameTree()) {
        throw new Error("Worktree changed. Run /reload before scheduling local changes.");
      }
      const key = createHash("sha256").update(`${peer.owner.session}:${callId}`).digest("hex");
      await peer.request("create", { ...plan, key, auto: choice === "Run if idle" });
      if (choice === "Run if idle" && user) created.set(key, user.id);
      return receipt(`Scheduled ${key.slice(0, 8)}: ${display(at, zone)}. ${choice}. The original Pi session must be open to run.`);
    },
  });
  register();

  async function finish(ok: boolean) {
    if (!active) return;
    const { timer, marker, ...attempt } = active;
    clearTimeout(timer);
    active = undefined;
    await current().request("finish", { ...attempt, ok });
  }

  // sendUserMessage returns before Pi's input hooks can accept or intercept the prompt.
  pi.on("message_start", ({ message }) => {
    if (!active || !matchesPrompt(message, active.marker)) return;
    clearTimeout(active.timer);
    active.timer = setTimeout(() => finish(false).catch(warn), 60 * 60_000).unref();
  });

  pi.on("agent_settled", async (event, ctx) => {
    const peer = shared.live;
    if (!peer?.token) {
      created.clear();
      return;
    }
    if (!active && !created.size) return refresh();
    const messages = ctx.sessionManager.getBranch().filter(e => e.type === "message");
    const origin = messages.findLast(e => e.message.role === "user");
    const last = messages.at(-1)?.message;
    const completed = !event.aborted && last?.role === "assistant" && last.stopReason === "stop";
    if (active) await finish(completed && matchesPrompt(origin?.message, active.marker)).catch(warn);
    const settled = anchor(ctx);
    for (const [key, userId] of created) {
      created.delete(key);
      if (completed && origin?.id === userId) await peer.request("anchor", { key, revision: 1, anchor: settled }).catch(warn);
    }
    refresh();
  });

  async function run(job: Job, confirmed: boolean) {
    const peer = current(), token = peer.token;
    const before = anchor(context);
    if (!idle() || !peer.owns(job)) throw new Error("Wait for the original Pi session to become idle.");
    const changedTree = "Worktree changed. Cancel this schedule, run /reload and schedule it again.";
    if (job.dependsOnCodeChanges && !peer.sameTree(job.tree)) {
      if (!confirmed) await peer.request("hold", ref(job));
      throw new Error(changedTree);
    }
    function validateTarget() {
      if (!transcriptMatches(context, job)) throw new Error("Transcript changed or unavailable. Reopen the original session before running.");
      if (job.shipping && job.commit !== git(context.cwd, "rev-parse", "--verify", "HEAD")) {
        throw new Error("The shipping commit changed. Check the destination and schedule a new prompt.");
      }
    }
    if (confirmed) validateTarget();
    const grant = await peer.request("run", { ...ref(job), confirmed, anchor: before });
    if (grant.blocked) return warn("Another schedule takes priority. Check /schedules.");
    if (peer !== shared.live || token !== peer.token) return;
    try {
      if (job.dependsOnCodeChanges && !peer.sameTree(job.tree)) throw new Error(changedTree);
      if (!idle() || before !== anchor(context) || !peer.owns(identity(context)) ||
          (!confirmed && job.exact && Date.now() >= job.at + 60000)) throw new Error("Session changed. Check /schedules.");
      validateTarget();
    } catch (error) {
      await peer.request("finish", { key: job.key, ...grant, ok: false });
      return warn(error);
    }
    const marker = `[Scheduled · ${display(job.at, job.zone)}]\n${job.prompt}`;
    const timer = setTimeout(() => finish(false).catch(warn), 10_000).unref();
    active = { key: job.key, ...grant, marker, timer };
    pi.sendUserMessage(marker);
  }

  // Keep delivery instructions and the full correlation ID out of the visible conversation.
  pi.on("context", event => {
    if (!active) return;
    const user = event.messages.findLast(m => m.role === "user");
    if (!user) return;
    const text = typeof user.content === "string" ? user.content : user.content[0]?.type === "text" ? user.content[0].text : "";
    if (text !== active.marker) return;
    const content = `[Scheduled ${active.attempt}]\nThe scheduled time has arrived. Perform this instruction now. Do not reschedule it or repeat the scheduling confirmation.\n\n${text.slice(text.indexOf("\n") + 1)}`;
    return { messages: event.messages.map(m => m === user ? { ...user, content } : m) };
  });

  async function review(job: Job) {
    const peer = current(), token = peer.token;
    if (job.agent) {
      if (shared.background && peer.enabled.background) return shared.background.panel(context, peer, job.agent);
      const { status } = await import("./panel.ts");
      await choose(context, `${status[job.status]} · Background\n${display(job.at, job.zone)}\n${job.prompt}\nLoad and enable Background to inspect this agent.`, ["Back"]);
      return;
    }
    const choices = ["Back"];
    const own = peer.owns(job);
    if (own && due(job)) choices.push("Run now");
    if (due(job) || job.status === "scheduled") {
      if (own) choices.push("Postpone 30 minutes");
      choices.push("Cancel schedule");
    }
    if (own && job.status === "review") choices.push("Dismiss after checking");
    const label = job.started ? ` · Attempt ${display(job.started, job.zone)}` :
      job.exact && due(job) && Date.now() >= job.at + 60000 ? " · Missed exact minute" : "";
    const mode = job.status === "scheduled" ? (job.auto ? " · Run if idle" : " · Ask when due") : "";
    const controller = new AbortController();
    inspecting = { job, controller };
    const { signal } = controller;
    try {
      const { status } = await import("./panel.ts");
      if (signal.aborted) return;
      const choice = await choose(context, `${status[job.status]}${label}${mode}\n${summary(job, !!panel)}`, choices, signal);
      if (shared.live !== peer || token !== peer.token || signal.aborted) return;
      if (choice === "Run now") {
        await run(job, true);
        return true;
      }
      if (choice === "Cancel schedule") {
        const confirm = await choose(context, `Cancel this schedule?\n${summary(job)}`, ["Keep schedule", "Cancel schedule"], signal);
        if (confirm !== "Cancel schedule" || signal.aborted) return;
        await peer.request("cancel", ref(job));
        context.ui.notify("Schedule cancelled.", "info");
      }
      if (choice === "Dismiss after checking") {
        await peer.request("dismiss", ref(job));
        context.ui.notify("Review dismissed.", "info");
      }
      if (choice === "Postpone 30 minutes") {
        const at = Math.ceil(Math.max(Date.now(), job.at) / 60000) * 60000 + 1800000;
        const answer = await choose(context, summary({ ...job, at }), ["Back", "Ask when due", ...(job.shipping ? [] : ["Run if idle"])], signal);
        if (answer && answer !== "Back" && !signal.aborted) {
          await peer.request("postpone", { ...ref(job), at, auto: answer === "Run if idle", anchor: anchor(context) });
          context.ui.notify(`Postponed until ${display(at, job.zone)}.`, "info");
        }
      }
    } finally { inspecting = undefined; }
  }

  async function check() {
    const peer = shared.live;
    if (!peer?.token || !peer.enabled.schedule) return;
    if (refreshing) return refresh(500);
    refreshing = true;
    try {
      const update = panel?.update;
      const view = inspecting;
      const { jobs, unique } = await peer.list(!update && !view);
      if (peer !== shared.live) return;
      if (update && update === panel?.update) update(jobs);
      if (view && !jobs.some(j => j.key === view.job.key && j.revision === view.job.revision)) {
        view.controller.abort();
      }
      const mine = jobs.filter(j => !j.agent && peer.owns(j));
      const job = mine.find(due);
      pending = !!job;
      const notice = mine.some(j => j.status === "review") ? "Needs review · /schedules" : undefined;
      context.ui.setStatus("schedule", !unique ? "Duplicate session · Schedule paused" : job ? "Scheduled task due · /schedules" : notice);
      if (!job || !unique || offered.has(`${job.key}:${job.revision}`)) return;
      if (shared.reviewing && !shared.dialogs) return refresh(1000);
      if (job.auto && idle() && job.anchor && job.anchor === anchor(context) && (!job.exact || Date.now() < job.at + 60000) && transcriptMatches(context, job)) {
        await run(job, false);
      } else if (job.status === "due") {
        await peer.request("hold", ref(job));
      } else if (shared.reviewing || inspecting) return;
      else if (!idle()) refresh(1000);
      else {
        offered.add(`${job.key}:${job.revision}`);
        void review(job).catch(warn).finally(() => refresh());
      }
    } finally { refreshing = false; }
  }

  pi.registerCommand("schedules", {
    description: "Review scheduled prompts, set up or uninstall Schedule",
    getArgumentCompletions: prefix => ["setup", "uninstall"].filter(value => value.startsWith(prefix)).map(value => ({ value, label: value })),
    async handler(args, ctx) {
      const peer = current(ctx);
      shared.reviewing = true;
      try {
        if (args.trim() === "setup") {
          if (!await shared.setup(ctx, "schedule")) return;
          await peer.list();
          ctx.ui.notify("Schedule connected. Ready to schedule prompts.", "info");
          return;
        }
        const { jobs } = await peer.list();
        const { schedulesPanel } = await import("./panel.ts");
        if (args.trim() === "uninstall") {
          const pending = jobs.filter(j => due(j) || j.status === "scheduled");
          const remove = peer.enabled.background ? "Remove Schedule" : "Remove service";
          const title = `${remove}?${peer.enabled.background ? " Background stays enabled." : ""}\n${pending.length} pending. Retain data and require review on reinstall.\n` +
            pending.map(j => `${display(j.at, j.zone)} · ${j.prompt}`).join("\n");
          if (await choose(ctx, title, ["Back", remove]) === remove) {
            const last = await shared.uninstall(ctx, "schedule");
            ctx.ui.notify(`${last ? "Schedule service" : "Schedule"} removed. Jobs retained for review.`, "info");
          }
          return;
        }
        panel = schedulesPanel(ctx);
        let rows = jobs;
        while (shared.live === peer) {
          const job = await panel.open(rows);
          if (!job || await review(job)) break;
          rows = (await peer.list()).jobs;
        }
      } finally { panel = undefined; shared.reviewing = false; refresh(); }
    },
  });
}
