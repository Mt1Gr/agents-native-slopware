import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { getAgentDir, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter, truncateToWidth } from "@earendil-works/pi-tui";
import { line } from "../tool-preview/extensions.ts";

type Thread = { id: string; title: string; project: string; path?: string; date: string };

async function history(): Promise<Thread[]> {
  // listAll reads whole transcripts. Keep only the fields used by the picker.
  return (await SessionManager.listAll()).map(s => ({
    id: s.id, title: line(s.name || s.firstMessage).slice(0, 200), project: line(basename(s.cwd)),
    path: s.path, date: s.modified.toLocaleDateString(),
  }));
}

async function running(dir: string) {
  const live = new Map<string, Thread>();
  for (const file of await readdir(dir).catch(() => [])) {
    if (!/^[1-9]\d*$/.test(file)) continue;
    try {
      process.kill(Number(file), 0);
      const thread: Thread = JSON.parse(await readFile(join(dir, file), "utf8"));
      live.set(thread.id, thread);
    } catch (error) {
      // A crashed Pi cannot remove its marker. Normal exits can race the read.
      if ((error as NodeJS.ErrnoException).code === "ESRCH") await rm(join(dir, file), { force: true });
    }
  }
  return live;
}

export default function threadPicker(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN || process.env.PI_SUBAGENT_RUN_ID) return;
  const dir = join(getAgentDir(), "thread-picker");
  const marker = join(dir, String(process.pid));
  let saved: Promise<Thread[]> | undefined;
  let expires = 0;
  async function sessions(self: string) {
    if (!saved || Date.now() >= expires) {
      expires = Date.now() + 30_000;
      saved = history();
    }
    const [past, live] = await Promise.all([saved, running(dir)]);
    const threads = new Map(past.map(t => [t.id, t]));
    for (const [id, t] of live) if (!threads.has(id)) threads.set(id, t);
    threads.delete(self);
    return { threads, live };
  }

  pi.on("session_start", async (_, ctx) => {
    if (ctx.mode !== "tui") return;
    const manager = ctx.sessionManager;
    const self = manager.getSessionId();
    const thread: Thread = {
      id: self, project: line(basename(manager.getCwd())), title: line(pi.getSessionName()) || "New session",
      path: manager.getSessionFile(), date: "",
    };
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(marker, JSON.stringify(thread), { mode: 0o600 });

    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: current.triggerCharacters,
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      applyCompletion: current.applyCompletion.bind(current),
      async getSuggestions(lines, row, col, options) {
        const prefix = lines[row].slice(0, col).match(/(?<!\S)@@[^@\s]*$/)?.[0];
        if (!prefix || /^\s*[!/]/.test(lines.join("\n"))) return current.getSuggestions(lines, row, col, options);
        const { threads, live } = await sessions(self);
        if (options.signal.aborted) return null;
        const matches = fuzzyFilter([...threads.values()], prefix.slice(2), t => `${t.title} ${t.project} ${t.id}`);
        const items = matches.sort((a, b) => Number(live.has(b.id)) - Number(live.has(a.id))).map(t => ({
          label: `${live.has(t.id) ? "●" : "○"} ${truncateToWidth(t.title, 40)}`,
          description: [t.project, live.has(t.id) ? "live" : t.date, t.id.slice(-8)].filter(Boolean).join(" · "),
          value: `@pi:${t.id}`,
        }));
        return items.length ? { prefix, items } : null;
      },
    }));
  });

  pi.on("session_shutdown", async (_, ctx) => {
    if (ctx.mode === "tui") await rm(marker, { force: true });
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (ctx.mode !== "tui" || event.messageType !== "user" || !event.prompt.includes("@pi:")) return;
    const ids = new Set(Array.from(event.prompt.matchAll(/(?<!\S)@pi:([\w.-]*[\w-])/g), m => m[1]));
    const { threads, live } = await sessions(ctx.sessionManager.getSessionId());
    const refs = [...ids].filter(id => threads.has(id)).map(id => ({
      id, live: live.has(id), transcript: threads.get(id)?.path,
    }));
    if (refs.length) return { message: {
      customType: "thread-references", content: `Pi sessions: ${JSON.stringify(refs)}`, display: false,
    } };
  });
}
