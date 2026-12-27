import { checkTiming, missed, ordered } from "../extensions/schedule/jobs.mjs";

const pending = (t) => t && !["dispatched", "cancelled"].includes(t.status);

// Called only by the host's serial queue. A trigger holds a reference, never
// the input, credentials or permissions that Background approved.
export function dispatch(jobs, agents, now, changed) {
  const triggers = async () => (await jobs.list()).filter((t) => t.agent);

  async function recover() {
    const saved = await triggers();
    for (const row of agents.legacy()) {
      if (!saved.some((t) => t.agent === row.id)) {
        await jobs.schedule({ ...row, agent: row.id }, "Imported schedule. Confirm before starting.");
      }
      agents.migrated(row.id);
    }
    const imported = await triggers();
    const linked = new Set(imported.map((t) => t.agent));
    for (const id of agents.preparedIds()) {
      if (!linked.has(id)) agents.cancel(id, "Scheduling interrupted before confirmation. Schedule again.");
    }
    for (const t of imported) {
      if (t.status === "review") {
        if (agents.cancelled(t.agent)) await jobs.transition(t, "cancelled");
        else agents.hold(t.agent, t.reason);
      }
      if (t.status === "cancelled" && agents.prepared(t.agent)) agents.cancel(t.agent);
    }
  }

  async function drain() {
    for (const t of (await triggers()).sort(ordered)) {
      if (!pending(t) || t.status === "review" || t.at > now()) continue;
      // A lost acknowledgement must win over both expiry and another attempt.
      let receipt = agents.receipt(t);
      if (!receipt) {
        if (t.status !== "dispatching") await jobs.transition(t, "dispatching");
        if (!agents.prepared(t.agent, t.approval) || missed(t, now())) {
          const reason = missed(t, now()) ? "Missed exact minute" : "Approval changed. Review before starting.";
          await jobs.transition(t, "review", reason);
          agents.hold(t.agent, reason);
          continue;
        }
        receipt = agents.admit({ agent: t.agent, approval: t.approval, dispatch: t.dispatch, queue: !t.exact });
      }
      if (receipt.status === "accepted") await jobs.transition(t, "dispatched");
    }
  }

  async function revoke() {
    for (const t of await triggers()) {
      if (!pending(t)) continue;
      if (agents.receipt(t)) await jobs.transition(t, "dispatched");
      else await jobs.transition(t, "review", "Approval revoked on uninstall");
    }
  }

  function project(row, trigger) {
    if (!trigger) return row;
    const { at, exact, zone, status, reason } = trigger;
    const timing = { delayed: true, at, exact, zone };
    if (!pending(trigger)) return { ...row, ...timing };
    return { ...row, ...timing, status: status === "review" ? "review" : "scheduled", result: reason };
  }

  async function request(peer, msg, unique) {
    const { action, agent, plan } = msg;
    if (["list", "get", "events"].includes(action)) {
      const rows = await agents.request(peer, msg, unique);
      const lookup = new Map((await triggers()).map((t) => [t.agent, t]));
      const decorate = (row) => project(row, lookup.get(row.id));
      if (action === "events") return { ...rows, events: rows.events.map(decorate) };
      return action === "list" ? rows.map(decorate) : decorate(rows);
    }
    if (!["schedule", "edit", "model", "stop", "review"].includes(action)) return agents.request(peer, msg, unique);
    if (!unique) throw Error("Close duplicate Pi sessions before controlling agents");
    if (action === "schedule" && agent) throw Error("Use edit to change an existing schedule");
    const trigger = agent && (await triggers()).find((t) => t.agent === agent);
    if (action !== "schedule" && !pending(trigger)) return agents.request(peer, msg, unique);
    const current = agent && agents.get(agent, peer);
    if (current && current.revision !== msg.revision) throw Error("Agent changed. Refresh /background before acting.");
    if (action === "stop") {
      if (agents.receipt(trigger)) {
        await jobs.transition(trigger, "dispatched");
        throw Error("Already dispatched. Open /background to stop the agent.");
      }
      await jobs.transition(trigger, "cancelled");
      agents.cancel(agent);
    } else if (action === "review") {
      if (trigger.status !== "review") throw Error("Refresh /schedules before approving");
      await jobs.startNow(trigger, current.approval);
      await drain();
    } else {
      if (trigger?.status === "review" && action !== "edit")
        throw Error("Review the held assignment before changing it");
      const { at, zone, exact, ...assignment } = action === "model" ? trigger : plan;
      const timing = { at, zone, exact };
      checkTiming(timing, now());
      if (trigger) await jobs.transition(trigger, "review", "Edit interrupted. Check the assignment.");
      const row =
        action === "model"
          ? await agents.request(peer, msg, unique)
          : agents.prepare(peer, { ...msg, plan: assignment });
      if (!trigger) {
        const prior = (await triggers()).find((t) => t.agent === row.id);
        if (prior) {
          if (prior.at !== at || prior.zone !== zone || prior.exact !== exact) throw Error("Request ID reused");
          return project(row, prior);
        }
      }
      await jobs.schedule({ ...timing, agent: row.id, approval: row.approval });
      changed();
      return project(row, { ...timing, status: "scheduled" });
    }
    return agents.get(agent, peer);
  }
  return { recover, drain, request, revoke };
}

export function scheduleRow(t, row) {
  const tree = row?.tree ?? "";
  return {
    key: t.agent,
    agent: t.agent,
    session: t.agent,
    file: "",
    tree,
    cwd: tree,
    revision: row?.revision ?? t.revision,
    order: t.order,
    at: t.at,
    zone: t.zone,
    exact: t.exact,
    status: ["due", "dispatching"].includes(t.status) ? "scheduled" : t.status,
    prompt: row ? `${row.name} · ${row.prompt}` : "Background unavailable. Enable /background setup to inspect.",
    auto: false,
    shipping: false,
    commit: null,
    dependsOnCodeChanges: false,
    anchor: null,
  };
}
