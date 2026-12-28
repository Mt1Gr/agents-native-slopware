import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { text } from "../../automation/protocol.mjs";
import { choices, SubscriptionRequired, subscriptionModels } from "./models.mjs";
import { discardRun, openRunner } from "./runner.mjs";
import { cleanup, diff, prepareWorkspace, workspaceTools } from "./workspace.mjs";

const busy = (j) => ["running", "waiting", "queued"].includes(j.status);
const complete = (j) => ["finished", "failed", "stopped"].includes(j.status);
const sessionKey = (peer) => (peer.temporary ? peer.token : JSON.stringify([peer.owner.session, peer.owner.file]));

function project(tree) {
  try {
    return realpathSync(
      execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
        cwd: tree,
        encoding: "utf8",
        stdio: "pipe",
        timeout: 3000,
      }).trim(),
    );
  } catch {
    return tree;
  }
}

function assignment(plan) {
  const { name, prompt, profile, provider, model, base, commands, maxTurns, minutes } = plan;
  if (
    !text(name, 80) ||
    !text(prompt, 4096) ||
    !text(profile, 4096) ||
    !isAbsolute(profile) ||
    !text(provider, 128) ||
    !text(model, 256) ||
    !(base === null || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) ||
    !Array.isArray(commands) ||
    commands.length > 20 ||
    commands.some((c) => !base || !text(c, 1024) || /[\r\n]/.test(c)) ||
    ![maxTurns, minutes].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 10000)
  )
    throw Error("Invalid background assignment");
  return {
    name,
    prompt,
    profile,
    provider,
    model,
    base,
    commands: [...commands],
    maxTurns,
    minutes,
    rounds: 0,
    usedMs: 0,
  };
}

// The service owns admission and routing. Durable owns the transcript and all model work.
export function supervisor(dir, changed, now, runtime = { openRunner, subscriptionModels, choices }) {
  const db = new DatabaseSync(join(dir, "background.sqlite"));
  db.exec(`CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS log (agent TEXT, line TEXT);
    CREATE INDEX IF NOT EXISTS by_agent ON log(agent);`);
  const save = db.prepare("INSERT OR REPLACE INTO agents VALUES (?,?)");
  const append = db.prepare("INSERT INTO log VALUES (?,?)");
  const records = new Map(
    db
      .prepare("SELECT * FROM agents")
      .all()
      .map((r) => [r.id, JSON.parse(r.data)]),
  );
  const live = new Map();
  const notices = new Map();
  let closing = false,
    timer,
    sequence = 0;
  const all = () => [...records.values()];
  function store(j) {
    save.run(j.id, JSON.stringify(j));
  }
  function update(j, fields) {
    const next = { ...j, ...fields, revision: j.revision + 1 };
    store(next);
    Object.assign(j, next);
    changed();
  }
  function log(j, line) {
    append.run(j.id, String(line).slice(0, 16000));
  }
  function notify(j, fields) {
    update(j, { ...fields, event: randomUUID(), unread: true, delivered: false, uncertain: false });
  }
  function review(j, reason) {
    notify(j, {
      status: "review",
      result: reason,
      question: undefined,
      since: undefined,
      stopping: undefined,
      sending: undefined,
      reply: undefined,
      effects: [],
    });
  }
  function charge(j) {
    if (j.since !== undefined) {
      j.usedMs += Math.max(0, now() - j.since);
      j.since = now();
    }
  }
  for (const j of all()) sequence = Math.max(sequence, j.position ?? 0);
  for (const j of all()) {
    // Never queue a pending start from a previous Schedule installation.
    if (j.status === "prepared" || j.status === "scheduled" || (j.delayed && j.status === "review" && !j.started)) {
      update(j, { status: "stopped", result: "Delayed starts are no longer supported." });
      continue;
    }
    if (j.position === undefined) update(j, { position: ++sequence });
    // A command decision belongs to a live permission callback, never a Durable text signal.
    const permission =
      j.question?.command || j.reply?.command || (typeof j.reply?.value === "boolean" && "command permission");
    if (j.effects.length || j.sending || permission || j.stopping) {
      review(
        j,
        `Interrupted. Inspect before continuing: ${j.effects.map((e) => e.description).join(", ") || permission || j.sending || "stop"}`,
      );
    } else if (j.status === "running") update(j, { status: "queued", since: undefined });
  }

  function snapshot(j, peer, full = false) {
    const { owner, effects, history, next, diff, reply, legacy, admission, position, cancelled, ...row } = j;
    const mine = owner === sessionKey(peer);
    return {
      archived: false,
      unread: false,
      ...row,
      mine,
      local: j.project === peer.project,
      supervisor: mine ? "Here" : j.supervisor,
      usedMs: j.usedMs + (j.since === undefined ? 0 : Math.max(0, now() - j.since)),
      result: full ? j.result : j.result?.slice(0, 500),
      queued: next.length,
      ...(full && {
        history: history.slice(-20),
        activity: db
          .prepare("SELECT line FROM log WHERE agent=? ORDER BY rowid DESC LIMIT 100")
          .all(j.id)
          .reverse()
          .map((r) => r.line.slice(0, 1200)),
      }),
    };
  }

  function get(id, peer) {
    peer.project ??= project(peer.owner.tree);
    const j = records.get(id);
    return j && snapshot(j, peer, true);
  }

  function draft(peer, { key, plan }) {
    if (!text(key, 128) || plan.profile !== peer.profile) throw Error("Invalid launch identity");
    return {
      ...assignment(plan),
      id: randomUUID(),
      key,
      tree: peer.owner.tree,
      project: peer.project,
      owner: sessionKey(peer),
      supervisor: peer.owner.session.slice(-8),
      status: "queued",
      position: ++sequence,
      run: randomUUID(),
      revision: 1,
      order: records.size,
      history: [],
      effects: [],
      next: [],
    };
  }

  function wait(j, id, text, command) {
    if (closing || j.stopping || j.question?.id === id || j.reply?.id === id) return;
    charge(j);
    notify(j, { status: "waiting", question: { id, text: String(text).slice(0, 4096), command }, since: undefined });
    pump();
  }
  async function launch(j, handle) {
    let models, result, failure, paused;
    try {
      models = await runtime.subscriptionModels(j.profile);
      handle.available = async () =>
        models.getModel(j.provider, j.model) && (await models.getAvailable(j.provider)).some((m) => m.id === j.model);
      if (!(await handle.available())) throw new SubscriptionRequired();
      if (project(j.tree) !== j.project || realpathSync(j.tree) !== j.tree)
        throw Error("Project changed since approval");
      if (closing || j.stopping) return;
      j.cwd = prepareWorkspace(j, dir);
      store(j);
      const tools = workspaceTools(j, {
        begin(description) {
          if (closing || j.stopping) throw Error("Stopping");
          const id = randomUUID();
          j.effects.push({ id, description });
          store(j);
          return id;
        },
        end(id) {
          // The tool returned, but Durable has not committed its result yet.
          j.effects.find((e) => e.id === id).returned = true;
          store(j);
        },
        approve(command, signal) {
          if (j.question || j.stopping || closing || signal?.aborted) return false;
          return new Promise((resolve) => {
            handle.permission = resolve;
            signal?.addEventListener("abort", () => resolve(false), { once: true });
            wait(j, randomUUID(), `Allow this command in ${j.cwd}?`, command);
          });
        },
      });
      handle.runner = await runtime.openRunner({
        path: join(dir, `${j.id}.sqlite`),
        models,
        tools,
        job: { ...j },
        question: (id, text) => wait(j, id, text),
        activity: (line) => log(j, line),
        beforeRequest() {
          j.effects = j.effects.filter((e) => !e.returned);
          store(j);
          if (j.rounds >= j.maxTurns) throw Error("Assignment tool limit reached");
        },
        toolOutput: (name, output) => log(j, `${name}: ${output}`),
        round(model, task) {
          if (j.generation === task) return;
          j.generation = task;
          if (model === j.model) j.pendingModel = undefined;
          j.rounds++;
          store(j);
          if (j.rounds > j.maxTurns) throw Error("Assignment tool limit reached");
        },
      });
      const done = handle.runner.done;
      if (closing) await handle.runner.close();
      else if (j.stopping) await handle.runner.stop();
      else if (j.reply) await reply(j, handle);
      result = await done;
    } catch (error) {
      paused = error instanceof SubscriptionRequired;
      failure = error.message;
    } finally {
      try {
        await handle.runner?.close();
        await models?.settleCredentialWrites();
      } catch (error) {
        failure = error.message;
      }
      live.delete(j.id);
      charge(j);
      if (!closing && paused && !j.stopping && !j.effects.length && !j.sending) {
        // Keep the same run and any queued answer until sign-in is restored.
        notify(j, { status: "paused", result: failure, since: undefined });
        pump();
      } else if (!closing) {
        const status = j.stopping ? "stopped" : failure ? "failed" : "finished";
        const answer = String(j.stopping || failure || result || "No answer").slice(0, 48000);
        log(j, answer);
        if (status !== "finished" && j.next.length) {
          for (const next of j.next) j.history.push(`Needs fresh approval: ${next.prompt}`);
          j.next = [];
        }
        if (j.effects.length || j.sending)
          review(j, `Check interrupted work: ${j.sending || j.effects.map((e) => e.description).join(", ")}`);
        else {
          if (j.base && j.cwd) {
            try {
              j.diff = diff(j);
            } catch (error) {
              j.diff = error.message;
            }
          }
          notify(j, {
            status,
            result: answer,
            since: undefined,
            question: undefined,
            stopping: undefined,
            reply: undefined,
            pendingModel: undefined,
          });
          if (status === "finished" && j.next.length) follow(j, j.next.shift());
        }
        pump();
      } else store(j);
    }
  }

  async function reply(j, handle) {
    const { id, value } = j.reply;
    if (!handle.permission && !(await handle.available())) return handle.runner.pause();
    if (closing || j.stopping) return;
    j.sending = "answer to " + id;
    store(j);
    if (handle.permission) {
      handle.permission(value);
      handle.permission = undefined;
    } else await handle.runner.answer(id, value);
    update(j, { sending: undefined, reply: undefined });
  }
  function follow(j, plan) {
    j.history.push(`${j.prompt}\n${j.status}: ${j.result?.slice(0, 4000)}`);
    update(j, {
      ...plan,
      status: "queued",
      run: plan.run ?? randomUUID(),
      position: ++sequence,
      generation: undefined,
      result: undefined,
      started: undefined,
      archived: false,
      diff: undefined,
    });
    pump();
  }
  async function stop(j, reason) {
    const handle = live.get(j.id);
    if (!handle) {
      if (j.started && j.cwd) await discardRun(join(dir, `${j.id}.sqlite`));
      notify(j, {
        status: "stopped",
        result: reason,
        question: undefined,
        next: [],
        since: undefined,
        reply: undefined,
      });
      return;
    }
    update(j, { stopping: reason, next: reason === "Stopped" ? [] : j.next });
    handle.permission?.(false);
    handle.runner?.stop().catch((error) => log(j, error.message));
  }
  function pump() {
    if (closing || !timer) return;
    let slots = 2 - all().filter((j) => j.status === "running").length;
    for (const j of all()
      .filter(busy)
      .sort((a, b) => a.position - b.position)) {
      if (j.status === "running") {
        charge(j);
        store(j);
        if (!j.stopping && j.usedMs >= j.minutes * 60000) stop(j, "Active time exhausted");
        continue;
      }
      if (j.status !== "queued") continue;
      if (j.usedMs >= j.minutes * 60000) {
        review(j, "Active time exhausted");
        continue;
      }
      if (slots <= 0) continue;
      slots--;
      update(j, { status: "running", started: j.started ?? now(), since: now() });
      const handle = live.get(j.id);
      if (handle) {
        void reply(j, handle).catch((error) => stop(j, error.message));
      } else {
        const fresh = {};
        live.set(j.id, fresh);
        fresh.task = launch(j, fresh);
      }
    }
  }

  async function request(peer, msg, unique) {
    const { action, agent, plan, revision, value } = msg;
    peer.project ??= project(peer.owner.tree);
    const owner = sessionKey(peer);
    const supervisor = peer.owner.session.slice(-8);
    const j = records.get(agent);
    if (action === "list")
      return all()
        .slice(msg.offset || 0, (msg.offset || 0) + 12)
        .map((item) => snapshot(item, peer));
    if (action === "events") {
      const pending = all().filter((item) => item.unread && (item.owner === owner || item.project === peer.project));
      const messages = notices.get(owner) ?? [];
      notices.delete(owner);
      return {
        notices: messages,
        count: pending.length,
        events: unique
          ? pending
              .filter((item) => item.owner === owner && !item.delivered)
              .slice(0, 4)
              .map((item) => snapshot(item, peer))
          : [],
      };
    }
    if (action === "models") return runtime.choices(j?.profile ?? peer.profile);
    if (action === "get" && j) return snapshot(j, peer, true);
    if (!unique) throw Error("Close duplicate Pi sessions before controlling agents");
    if (action === "start") {
      if (plan.at !== undefined && plan.at !== 0) throw Error("Background starts must be immediate");
      const prior = all().find((item) => item.key === msg.key);
      if (prior) return snapshot(prior, peer);
      const item = draft(peer, msg);
      store(item);
      records.set(item.id, item);
      changed();
      pump();
      return snapshot(item, peer);
    }
    if (!j || j.revision !== revision || j.stopping || j.sending)
      throw Error("Agent changed. Refresh /background before acting.");
    if (
      msg.automatic &&
      (action !== "answer" ||
        j.owner !== owner ||
        j.event !== msg.event ||
        !j.uncertain ||
        peer.supervision?.event !== j.event ||
        peer.supervision?.revision !== revision)
    )
      throw Error("Stale supervision event");
    const runner = live.get(j.id)?.runner;
    if (action === "take") {
      notices.set(j.owner, [...(notices.get(j.owner) ?? []), `${j.name}: supervision moved to ${supervisor}.`]);
      notices.set(owner, [...(notices.get(owner) ?? []), `Supervising ${j.name} here.`]);
      update(j, { owner, supervisor, delivered: false, uncertain: false });
    } else if (action === "delivered" && j.owner === owner && j.unread && !j.delivered) {
      update(j, { delivered: true, uncertain: true });
      // Only the live delivery can answer. A snapshot or a reconnected session cannot recreate it.
      peer.supervision = { event: j.event, revision: j.revision };
    } else if (action === "release" && j.owner === owner && j.uncertain)
      update(j, { delivered: false, uncertain: false });
    else if (action === "received" && j.owner === owner && j.uncertain) {
      j.uncertain = false;
      store(j);
    } else if (action === "read" && !j.question) update(j, { unread: false });
    else if (action === "stop" && !complete(j)) await stop(j, "Stopped");
    else if (action === "retry" && j.status === "paused") {
      update(j, { status: "queued", unread: false, result: undefined });
      pump();
    } else if (
      action === "answer" &&
      j.status === "waiting" &&
      j.question.id === msg.question &&
      (j.question.command ? !msg.automatic && typeof value === "boolean" : text(value, 4096))
    ) {
      update(j, {
        reply: { id: j.question.id, command: j.question.command, value },
        question: undefined,
        status: "queued",
        unread: false,
        uncertain: false,
      });
      pump();
    } else if (action === "steer" && runner && j.status === "running" && text(value, 4096)) {
      update(j, { sending: "feedback" });
      try {
        await runner.steer(value, randomUUID());
      } finally {
        update(j, { sending: undefined });
      }
    } else if (action === "follow" && (busy(j) || complete(j)) && (!j.cleaned || msg.replaceWorkspace === true)) {
      const next = assignment({ ...j, commands: [], prompt: value });
      if (j.cleaned) Object.assign(next, { cwd: undefined, cleaned: false });
      if (busy(j)) update(j, { next: [...j.next, next] });
      else follow(j, next);
    } else if (action === "model" && text(msg.model, 256) && text(msg.provider, 128)) {
      if (j.status === "running" && !runner) throw Error("Agent starting. Try again shortly.");
      const available = await runtime.choices(j.profile);
      if (!available.some((m) => !m.reason && m.model === msg.model && m.provider === msg.provider))
        throw Error("Subscription unavailable");
      if (j.revision !== revision) throw Error("Agent changed. Review again.");
      for (const next of j.next) Object.assign(next, { provider: msg.provider, model: msg.model });
      update(j, {
        provider: msg.provider,
        model: msg.model,
        pendingModel: j.started && !complete(j) ? msg.model : undefined,
      });
      if (runner) await runner.model(msg.provider, msg.model);
    } else if (action === "archive" && complete(j)) update(j, { archived: !!value, unread: false });
    else if (action === "cleanup" && complete(j) && j.cwd && j.base && !j.cleaned) {
      cleanup(j);
      update(j, { cleaned: true });
    } else if (action === "diff" && j.base) return j.cleaned ? j.diff : diff(j);
    else if (action === "review" && j.status === "review" && !j.started) {
      update(j, { status: "queued", position: ++sequence, unread: false, result: undefined });
      pump();
    } else throw Error("Action unavailable. Check the latest agent state.");
    return snapshot(j, peer);
  }
  return {
    request,
    get,
    pump() {
      timer ??= setInterval(pump, 1000);
      pump();
    },
    revoke() {
      if (all().some((j) => busy(j) || j.status === "paused"))
        throw Error("Stop active background agents before uninstalling");
    },
    async close() {
      closing = true;
      clearInterval(timer);
      await Promise.all(
        [...live.values()].map(async (handle) => {
          handle.permission?.(false);
          await handle.runner?.close();
          await handle.task;
        }),
      );
      db.close();
    },
  };
}
