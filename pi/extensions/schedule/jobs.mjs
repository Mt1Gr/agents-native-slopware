import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineDoc, defineSignal, defineTask, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { str } from "@earendil-works/pi-schema";
import { text } from "../../automation/protocol.mjs";

const schedules = defineDoc({
  kind: "schedule.jobs",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ jobs: [] }),
  checkpointWhen: () => true,
});
const stop = defineSignal({ name: "schedule.stop", version: 1, schema: str() });
const done = { status: "terminal", outcome: { status: "completed", result: null } };
export const pending = (job) => ["scheduled", "due", "waiting"].includes(job.status);
export const ordered = (a, b) => a.at - b.at || a.order - b.order;
export const same = (a, b) => a.session === b.session && a.file === b.file && a.cwd === b.cwd;
export const missed = (job, now) => job.exact && now >= job.at + 60000;

function update(job, changes) {
  Object.assign(job, changes);
  job.revision++;
}

function hold(job) {
  // Revoke this occurrence's approval, not the delivery mode of the whole series.
  update(job, { status: "waiting", anchor: null, auto: !!job.everyMinutes && job.auto });
}

// Never dispatch in a Durable phase: a crash can replay the whole phase.
export async function openJobs(path, changed, now = Date.now) {
  const deadline = defineTask({
    name: "schedule.deadline",
    version: 1,
    initial: () => ({ phase: "sleep" }),
    phases: {
      sleep: (task, runtime, ctx) =>
        runtime.commit(
          () => ({
            status: "sleeping",
            until: task.input.at,
            signals: [stop.key("stop")],
            checkpoint: { phase: "due" },
          }),
          ctx,
        ),
      due: async (task, runtime, ctx) => {
        await runtime.commit(async (tx) => {
          const { jobs } = await tx.doc(schedules, runtime.conversationId);
          const job = jobs.find((j) => j.task === task.id);
          if (job?.status === "scheduled") update(job, { status: "due" });
          return done;
        }, ctx);
        changed();
      },
    },
    abort: (_, runtime, ctx) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
  });
  const registry = createRegistry();
  registry.install({ name: "schedule", tasks: [deadline] });
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    { registry, models: createModels(), now },
    context,
  );
  const root = await harness.root(context);
  const commit = (fn) => root.commit(async (tx) => fn((await tx.doc(schedules, root.id)).jobs, tx), context);
  const list = async () => (await harness.snapshot(schedules, root.id, context)).jobs;
  const arm = (tx, at) => tx.createTask(deadline, { at }, { ownership: { kind: "conversation" } });

  async function interrupt(attempts) {
    await commit((jobs) => {
      for (const job of jobs) {
        if (job.status === "running" && (!attempts || attempts.has(job.attempt))) update(job, { status: "review" });
      }
    });
  }
  await interrupt();
  harness.resume();

  async function action(owner, message, attempts) {
    const { op, key, revision, at } = message;
    return commit(async (jobs, tx) => {
      const job = jobs.find((j) => !j.agent && j.key === key);
      // A service predating recurrence must reject the request, not silently run it once.
      if (op === "create" || op === "repeat") {
        const { prompt, zone, exact, auto, dependsOnCodeChanges, shipping, commit = null } = message;
        if (
          !text(key, 128) ||
          !text(prompt, 4096) ||
          !text(zone, 100) ||
          (shipping ? !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) : commit !== null) ||
          ![exact, auto, dependsOnCodeChanges, shipping].every((b) => typeof b === "boolean") ||
          (auto && shipping)
        ) {
          throw new Error("Invalid schedule");
        }
        new Intl.DateTimeFormat("en", { timeZone: zone });
        const input = { ...owner, key, prompt, zone, at, exact, auto, dependsOnCodeChanges, shipping, commit };
        if (op === "repeat") {
          const { everyMinutes } = message;
          if (shipping || !Number.isInteger(everyMinutes) || everyMinutes < 15 || everyMinutes > 525600) {
            throw Error("Repeat non-shipping tasks every 15 minutes to 365 days.");
          }
          input.everyMinutes = everyMinutes;
        }
        const fingerprint = JSON.stringify(input);
        if (job) {
          if (job.fingerprint !== fingerprint) throw new Error("Request ID reused");
          return key;
        }
        checkTime(at, now());
        const task = await arm(tx, at);
        jobs.push({ ...input, fingerprint, task, order: jobs.length, revision: 1, status: "scheduled", anchor: null });
        return key;
      }
      if (op === "cancel" && job?.attempt) throw new Error("Too late to cancel. Check the original session.");
      if (!job || job.revision !== revision) throw new Error("Schedule changed. Reopen /schedules.");
      if (op === "cancel" && pending(job)) {
        if (job.status === "scheduled") await tx.signal(job.task, stop, "stop", "cancel");
        update(job, { status: "cancelled" });
        return;
      }
      if (!same(job, owner)) throw new Error("Open the original session");
      if (op === "finish" && job.status === "running" && attempts.has(job.attempt) && message.attempt === job.attempt) {
        if (message.ok !== true) update(job, { status: "review" });
        else if (!job.everyMinutes || message.stop === true) update(job, { status: "finished" });
        else {
          // Skip missed slots without drifting by the duration of each run.
          const interval = job.everyMinutes * 60000;
          const next = job.at + Math.max(1, Math.floor((now() - job.at) / interval) + 1) * interval;
          update(job, {
            status: "scheduled",
            at: next,
            task: await arm(tx, next),
            attempt: null,
            started: null,
            anchor: text(message.anchor, 128) ? message.anchor : null,
          });
        }
        return;
      }
      if (op === "dismiss" && job.status === "review") {
        update(job, { status: "dismissed" });
        return;
      }
      if (!pending(job)) throw new Error("Schedule is no longer pending. Check the original session.");
      if (op === "anchor" && job.status === "scheduled" && !job.anchor && text(message.anchor, 128)) {
        update(job, { anchor: message.anchor });
        return;
      }
      if (op === "postpone" || op === "move") {
        if (op === "move") checkTiming({ at, zone: message.zone, exact: job.exact }, now());
        else checkTime(at, Math.max(now(), job.at));
        if (job.status === "scheduled") await tx.signal(job.task, stop, "stop", "postpone");
        const task = await arm(tx, at);
        if (op === "move") {
          update(job, { task, at, zone: message.zone, status: "scheduled", anchor: null });
          return job.revision;
        }
        update(job, {
          task,
          at,
          status: "scheduled",
          auto: !job.shipping && message.auto === true,
          anchor: text(message.anchor, 128) ? message.anchor : null,
        });
        return;
      }
      if (job.status === "scheduled" || job.at > now()) throw new Error("Not due");
      if (op === "hold") {
        hold(job);
        return;
      }
      if (op !== "run") throw new Error("Invalid decision");
      if (
        message.confirmed !== true &&
        (!job.auto || !job.anchor || job.anchor !== message.anchor || missed(job, now()))
      ) {
        throw new Error("Approval required");
      }
      const conflicts = (other) =>
        same(job, other) || (job.dependsOnCodeChanges && other.dependsOnCodeChanges && job.tree === other.tree);
      const busy = jobs.some((j) => conflicts(j) && ["running", "review"].includes(j.status));
      const earlier = jobs.some((j) => pending(j) && same(job, j) && ordered(j, job) < 0);
      if (busy || earlier) {
        hold(job);
        return { blocked: true };
      }
      for (const other of jobs) {
        if (
          other.key !== key &&
          pending(other) &&
          other.at <= now() &&
          conflicts(other) &&
          other.status !== "waiting"
        ) {
          hold(other);
        }
      }
      const attempt = randomUUID();
      update(job, { status: "running", attempt, started: now() });
      return { attempt, revision: job.revision };
    });
  }
  // Keep the trigger in the same Durable document and clock as reminders. Only
  // the host, outside a replayable phase, can turn a due trigger into a run.
  async function schedule({ agent, approval, at, zone, exact }, reason) {
    if (!reason) checkTiming({ at, zone, exact }, now());
    return commit(async (jobs, tx) => {
      const prior = jobs.find((j) => j.agent === agent);
      if (prior && prior.status !== "review") throw Error("Trigger already exists");
      const trigger = {
        agent,
        approval,
        at,
        zone,
        exact,
        dispatch: randomUUID(),
        reason: reason ?? null,
        status: reason ? "review" : "scheduled",
        task: reason ? null : await arm(tx, at),
      };
      if (prior) update(prior, trigger);
      else jobs.push({ ...trigger, order: jobs.length, revision: 1 });
    });
  }
  async function transition(trigger, status, reason = null) {
    await commit(async (jobs, tx) => {
      const job = jobs.find((j) => j.dispatch === trigger.dispatch);
      if (!job || !["scheduled", "due", "dispatching", "review"].includes(job.status)) throw Error("Trigger changed");
      if (job.status === "scheduled") await tx.signal(job.task, stop, "stop", status);
      update(job, { status, reason });
    });
    changed();
  }
  return {
    schedule,
    transition,
    startNow: (trigger, approval) =>
      commit((jobs) => {
        const job = jobs.find((j) => j.dispatch === trigger.dispatch);
        if (job?.status !== "review") throw Error("Trigger changed");
        update(job, { status: "due", approval, dispatch: randomUUID(), reason: null, at: now(), exact: false });
      }),
    action,
    list,
    interrupt,
    resume: () => harness.resume(),
    close: () => harness.close(context),
    revoke: () =>
      commit((jobs) => {
        for (const job of jobs) if (!job.agent && pending(job)) update(job, { auto: false });
      }),
  };
}

export function checkTiming({ at, zone, exact }, now) {
  checkTime(at, now);
  if (!text(zone, 100) || typeof exact !== "boolean") throw Error("Invalid schedule");
  new Intl.DateTimeFormat("en", { timeZone: zone });
}

function checkTime(at, now) {
  if (!Number.isSafeInteger(at) || at <= now || at % 60000 || at > 8640000000000000)
    throw new Error("Choose a future minute");
}
