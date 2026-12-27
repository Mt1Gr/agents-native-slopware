import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { finish, type Pulse, read, save, stopping } from "./store.ts";
import { liveSessions } from "./tmux.ts";

export function inventory(root: string, live?: Set<string>, now = Date.now()) {
  if (!existsSync(root)) return [];
  let sessions = live;
  const runs = [];
  for (const id of readdirSync(root)) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    const dir = join(root, id);
    const job = read(dir, "job");
    if (!job) continue;
    const pulse = read(dir, "pulse");
    let result = read(dir, "result");
    let attention: string | undefined;
    let blocked: Pulse["blocked"];
    let contact: Pulse["contact"];
    if (!result) {
      sessions ??= liveSessions();
      const child = read(dir, "pending");
      const missing = !sessions.has(job.session) && now - job.started > 5000;
      if ((child || missing) && !stopping(dir, now)) {
        if (child) save(dir, "result", child, true);
        else
          finish(
            dir,
            "interrupted",
            "tmux session disappeared without a result. Inspect partial changes before resuming.",
          );
        result = read(dir, "result");
      } else if (now - (pulse?.heartbeat ?? job.started) > 30_000) {
        attention = "missing heartbeat";
      } else if (pulse?.blocked) {
        blocked = pulse.blocked;
        attention =
          blocked === "permission" ? "needs permission" : blocked === "auth" ? "needs sign-in" : "needs input";
      } else if (pulse?.contact?.expires) {
        if (now < pulse.contact.expires && read(dir, `reply-${pulse.contact.id}`) === undefined) {
          contact = pulse.contact;
          attention = "needs decision";
        }
      } else if (pulse && now - pulse.progress > 180_000) {
        attention = "no progress for 3 minutes";
      } else contact = pulse?.contact;
    }
    runs.push({ ...job, dir, pulse, result, attention, blocked, contact });
  }
  return runs.sort((a, b) => a.started - b.started);
}

export type Run = ReturnType<typeof inventory>[number];

export function questionId(run: Run) {
  return run.contact?.expires ? run.contact.id : undefined;
}

// A resume can fail before the child reports its session in a pulse.
export function sessionFile(run: Run) {
  return run.pulse?.file ?? run.resume;
}

export function savedSession(run: Run) {
  const file = sessionFile(run);
  return file && existsSync(file) ? file : undefined;
}

export function summary(run: Run) {
  const { id, name, model, session, pulse, result, attention, blocked } = run;
  return {
    id,
    name,
    model: pulse?.model ?? model,
    session,
    childId: pulse?.childId,
    state: result?.state ?? (blocked ? "blocked" : pulse ? "running" : "starting"),
    blocked,
    blockedSince: blocked ? pulse?.blockedSince : undefined,
    attach: blocked ? `tmux -L pi-tasks attach -t ${session}` : undefined,
    contact: run.contact,
    tool: pulse?.tool,
    attention,
    text: result?.text?.slice(-6000),
  };
}

// Send only after the parent settles. A successful send is not an acknowledgement:
// verify that the notice actually entered a model turn before retiring it.
export function pending(runs: Run[], branch: SessionEntry[]) {
  const seen = new Set<string>();
  const outcomes = new Map(runs.map((run) => [run.id, run.result?.state]));
  const edited = new Set<string>();
  let response: "answered" | "aborted" | undefined;
  for (let i = branch.length - 1; i >= 0; --i) {
    const e = branch[i];
    // Pi also persists a provider error as an assistant message. That isn't
    // a response. An explicit abort, however, must not restart a cancelled turn.
    if (e.type === "message" && e.message.role === "assistant" && e.message.stopReason !== "error") {
      response = e.message.stopReason === "aborted" ? "aborted" : "answered";
      // Later edits cannot undo delivery to this response. Earlier edits can
      // hide a result while leaving its original details in the raw branch.
      edited.clear();
    }
    if (!response) continue;
    if (e.type === "context_edit" && response !== "aborted") edited.add(e.targetId);
    if (
      e.type === "custom_message" &&
      e.customType === "pi-tasks" &&
      e.details &&
      typeof e.details === "object" &&
      "keys" in e.details &&
      Array.isArray(e.details.keys)
    )
      for (const key of e.details.keys) seen.add(key);
    if (
      e.type === "message" &&
      e.message.role === "toolResult" &&
      e.message.toolName === "task_status" &&
      !e.message.isError &&
      !edited.has(e.id)
    ) {
      const { details } = e.message;
      // A wait can return a mix of terminal and still-running rows.
      for (const row of Array.isArray(details) ? details : [details]) {
        if (row?.state && outcomes.get(row.id) === row.state) seen.add(row.id + ":done");
        if (row?.state === "blocked") seen.add(`${row.id}:blocked-${row.blockedSince ?? 0}`);
        if (row?.contact) seen.add(`${row.id}:contact-${row.contact.id}`);
      }
    }
  }
  const notices = [];
  for (const run of runs) {
    const kind = run.result
      ? "done"
      : run.blocked
        ? `blocked-${run.pulse?.blockedSince ?? 0}`
        : run.contact
          ? `contact-${run.contact.id}`
          : run.attention;
    if (!kind || read(run.dir, `acked-${kind}`)) continue;
    const key = run.id + ":" + kind;
    if (seen.has(key)) save(run.dir, `acked-${kind}`, true);
    else notices.push({ key, item: summary(run) });
  }
  return notices;
}
