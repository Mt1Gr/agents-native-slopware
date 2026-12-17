import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { checkout } from "../project-path/project.ts";
import { sideReferences } from "../side/reference.ts";
import { line } from "../tool-preview/extensions.ts";

type Thread = { id: string; title: string; project: string; branch?: string; path?: string; modified: number };

function age(modified: number) {
  const minutes = Math.floor((Date.now() - modified) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / 1440);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

function column(text: string, width: number) {
  const clipped = truncateToWidth(text, width, "…");
  return clipped + " ".repeat(width - visibleWidth(clipped));
}

async function location(cwd: string) {
  const { project, branch } = await checkout(cwd);
  return { project: line(project), branch: line(branch) };
}

async function history(): Promise<Thread[]> {
  // listAll reads whole transcripts. Keep only the fields used by the picker.
  const sessions = await SessionManager.listAll();
  const dirs = [...new Set(sessions.map(s => s.cwd))];
  const locations = new Map<string, Awaited<ReturnType<typeof location>>>();
  // Bound Git processes even for histories spanning hundreds of worktrees.
  for (let i = 0; i < dirs.length; i += 8) {
    await Promise.all(dirs.slice(i, i + 8).map(async cwd => locations.set(cwd, await location(cwd))));
  }
  return sessions.map(s => ({
    id: s.id, title: line(s.name || s.firstMessage).slice(0, 200), ...locations.get(s.cwd)!,
    path: s.path, modified: s.modified.getTime(),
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
      id: self, ...await location(manager.getCwd()), title: line(pi.getSessionName()) || "New session",
      path: manager.getSessionFile(), modified: Date.now(),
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
        const matches = fuzzyFilter([...threads.values()], prefix.slice(2), t => `${t.title} ${t.project} ${t.branch || ""} ${t.id}`);
        const projectWidth = matches.reduce((w, t) => Math.max(w, Math.min(24, visibleWidth(t.project))), 0);
        const branchWidth = matches.reduce((w, t) => Math.max(w, visibleWidth(t.branch || "")), 0);
        // Pi reserves 32 cells for the label and drops descriptions with ≤10 cells left.
        // Read the width at render time so resizing an open menu keeps the project visible.
        const room = () => (process.stdout.columns || 80) - 32 - 4 - 2;
        const compact = () => room() < Math.max(11, projectWidth);
        const items = matches.sort((a, b) => Number(live.has(b.id)) - Number(live.has(a.id))).map(t => {
          const open = live.has(t.id);
          const { theme } = ctx.ui;
          const dot = open ? theme.fg("accent", "●") : theme.fg("muted", "○");
          return {
            get label() {
              if (!compact()) return `${dot} ${theme.fg("text", truncateToWidth(t.title, 28, "…"))}`;
              const available = Math.max(2, process.stdout.columns - 10);
              const width = Math.min(projectWidth, Math.floor(available / 2));
              const text = `${column(t.title, available - width)}  ${truncateToWidth(t.project, width, "…")}`;
              return `${dot} ${theme.fg("text", text)}`;
            },
            get description() {
              if (compact()) return undefined;
              // Pi dims unselected descriptions. Restore normal intensity for the project.
              const name = "\x1b[22m" + theme.fg("text", column(t.project, projectWidth));
              const remaining = room() - projectWidth;
              if (remaining < 6) return name;
              const width = remaining >= 12 ? Math.min(branchWidth, remaining - 8) : 0;
              const branch = width ? theme.fg("muted", column(t.branch || "", width)) + "  " : "";
              return `${name}  ${branch}` + theme.fg("dim", open ? "live" : age(t.modified));
            },
            value: `@pi:${t.id}`,
          };
        });
        return items.length ? { prefix, items } : null;
      },
    }));
  });

  pi.on("session_shutdown", async (_, ctx) => {
    if (ctx.mode === "tui") await rm(marker, { force: true });
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (ctx.mode !== "tui" || event.messageType !== "user" || !event.prompt.includes("@pi:")) return;
    const draft = event.prompt.replace(sideReferences, "");
    const ids = new Set(Array.from(draft.matchAll(/(?<!\S)@pi:([\w.-]*[\w-])/g), m => m[1]));
    if (!ids.size) return;
    const { threads, live } = await sessions(ctx.sessionManager.getSessionId());
    const refs = [...ids].filter(id => threads.has(id)).map(id => ({
      id, live: live.has(id), transcript: threads.get(id)?.path,
    }));
    if (refs.length) return { message: {
      customType: "thread-references", content: `Pi sessions: ${JSON.stringify(refs)}`, display: false,
    } };
  });
}
