import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  type ExtensionAPI,
  getAgentDir,
  parseSessionEntries,
  type SessionHeader,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { decodePrintableKey, Editor, isKeyRelease } from "@earendil-works/pi-tui";
import { checkout } from "../../checkout.ts";
import { line } from "../../tui/text.ts";
import { publish, questionText, type Thread, text } from "./exchange.ts";
import { openPicker } from "./popup.ts";

async function location(cwd: string) {
  const { project, branch } = await checkout(cwd);
  return { project: line(project), branch: line(branch) };
}

// Skip cold files, then check message timestamps so renaming or copying an
// old session doesn't revive it. Keep only the metadata needed by the list.
async function recentSession(path: string, since: number, signal: AbortSignal) {
  const info = await stat(path);
  if (signal.aborted || !info.isFile() || info.mtimeMs < since) return;
  const stream = createReadStream(path, { encoding: "utf8" });
  try {
    let header: SessionHeader | undefined;
    let name: string | undefined;
    let firstMessage = "";
    let last = 0;
    for await (const row of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (signal.aborted) return;
      const [entry] = parseSessionEntries(row);
      if (!entry) continue;
      if (!header) {
        if (entry.type !== "session" || typeof entry.id !== "string" || typeof entry.cwd !== "string") return;
        header = entry;
        continue;
      }
      if (entry.type === "session_info") name = entry.name;
      if (entry.type !== "message" || !entry.message) continue;
      const { message } = entry;
      if (message.role !== "user" && message.role !== "assistant") continue;
      last = Math.max(last, message.timestamp ?? Date.parse(entry.timestamp));
      if (message.role === "user" && !firstMessage) firstMessage = text(message);
    }
    if (!header) return;
    const modified = new Date(last || header.timestamp);
    if (modified.getTime() >= since) return { id: header.id, cwd: header.cwd, path, name, firstMessage, modified };
  } finally {
    stream.destroy();
  }
}

async function recentSessions(since: number, signal: AbortSignal) {
  const root = join(getAgentDir(), "sessions");
  const sessions = [];
  for (const dir of await readdir(root).catch(() => [])) {
    if (signal.aborted) return [];
    const folder = join(root, dir);
    const files = (await readdir(folder).catch(() => [])).filter((f) => f.endsWith(".jsonl"));
    for (let i = 0; i < files.length; i += 8) {
      if (signal.aborted) return [];
      // One damaged or deleted transcript must not hide the rest of the list.
      const batch = await Promise.allSettled(
        files.slice(i, i + 8).map((file) => recentSession(join(folder, file), since, signal)),
      );
      for (const result of batch) if (result.status === "fulfilled" && result.value) sessions.push(result.value);
    }
  }
  return sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}

async function history(recent?: { since: number; signal: AbortSignal }): Promise<Thread[]> {
  const sessions = recent ? await recentSessions(recent.since, recent.signal) : await SessionManager.listAll();
  const dirs = [...new Set(sessions.map((s) => s.cwd))];
  const locations = new Map<string, Awaited<ReturnType<typeof location>>>();
  // Bound Git processes even for histories spanning hundreds of worktrees.
  for (let i = 0; i < dirs.length; i += 8) {
    if (recent?.signal.aborted) return [];
    await Promise.all(dirs.slice(i, i + 8).map(async (cwd) => locations.set(cwd, await location(cwd))));
  }
  return sessions.map((s) => ({
    id: s.id,
    title: (line(s.name) || questionText(s.firstMessage)).slice(0, 200),
    ...locations.get(s.cwd)!,
    path: s.path,
    modified: s.modified.getTime(),
  }));
}

async function running(dir: string, self: string) {
  const live = new Map<string, Thread>();
  for (const file of await readdir(dir).catch(() => [])) {
    const match = /^([1-9]\d*)(\.tmp)?$/.exec(file);
    if (!match || Number(match[1]) === process.pid) continue;
    try {
      process.kill(Number(match[1]), 0);
      if (match[2]) continue;
      const thread: Thread = JSON.parse(await readFile(join(dir, file), "utf8"));
      if (thread.id !== self) live.set(thread.id, thread);
    } catch (error) {
      // A crashed Pi cannot remove its marker. Normal exits can race the read.
      if ((error as NodeJS.ErrnoException).code === "ESRCH") await rm(join(dir, file), { force: true }).catch(() => {});
    }
  }
  return live;
}

export default function threadPicker(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN || process.env.PI_SUBAGENT_RUN_ID) return;
  const dir = join(getAgentDir(), "thread-picker");
  const marker = join(dir, String(process.pid));
  const start = publish(pi, marker);
  // A peer can open and close between history scans. Keep only the selected path.
  const selectedPaths = new Map<string, string>();
  let saved: Promise<Thread[]> | undefined;
  let expires = 0;
  function savedSessions() {
    if (!saved || Date.now() >= expires) {
      expires = Date.now() + 30_000;
      saved = history();
    }
    return saved;
  }

  pi.on("session_start", async (_, ctx) => {
    if (ctx.mode !== "tui") return;
    const manager = ctx.sessionManager;
    const self = manager.getSessionId();
    const branch = manager.getBranch();
    const last = branch.findLast((e) => e.type === "message");
    const thread: Thread = {
      id: self,
      ...(await location(manager.getCwd())),
      title: line(pi.getSessionName()) || "New session",
      path: manager.getSessionFile(),
      modified: last ? Date.parse(last.timestamp) : Date.now(),
    };
    await mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => {});
    start(thread, branch);

    const preference = { preview: false };
    ctx.ui.setWidget("thread-picker", (tui, theme) => {
      let close: (() => void) | undefined;
      const unsubscribe = ctx.ui.onTerminalInput((data) => {
        if (isKeyRelease(data) || (data !== "@" && decodePrintableKey(data) !== "@") || tui.hasOverlay()) return;
        if (!("getFocusedComponent" in tui) || typeof tui.getFocusedComponent !== "function") return;
        const editor = tui.getFocusedComponent();
        if (!(editor instanceof Editor) || /^\s*[!/]/.test(editor.getText())) return;
        const { line, col } = editor.getCursor();
        if (!/(?<!\S)@$/.test(editor.getLines()[line].slice(0, col))) return;
        // The first @ may still have a debounced file search pending. Dismiss it
        // before deleting the trigger, without replacing the draft or its paste markers.
        editor["cancelAutocomplete"]();
        editor["handleBackspace"]();
        close = openPicker(
          tui,
          theme,
          editor,
          preference,
          () => running(dir, self),
          async (recent) => (await (recent ? history(recent) : savedSessions())).filter((t) => t.id !== self),
          (thread) => {
            if (thread.path) selectedPaths.set(thread.id, thread.path);
            editor.insertTextAtCursor(`@pi:${thread.id} `);
          },
        );
        return { consume: true };
      });
      return {
        render: () => [],
        invalidate() {},
        dispose() {
          unsubscribe();
          close?.();
        },
      };
    });
  });

  pi.on("session_shutdown", async (_, ctx) => {
    selectedPaths.clear();
    if (ctx.mode === "tui") await rm(marker, { force: true }).catch(() => {});
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (ctx.mode !== "tui" || event.messageType !== "user" || !event.prompt.includes("@pi:")) return;
    const ids = new Set(Array.from(event.prompt.matchAll(/(?<!\S)@pi:([\w.-]*[\w-])/g), (m) => m[1]));
    if (!ids.size) return;
    const self = ctx.sessionManager.getSessionId();
    ids.delete(self);
    const live = await running(dir, self);
    const refs = [];
    for (const id of ids) {
      const peer = live.get(id);
      if (peer) {
        refs.push({ id, live: true, transcript: peer.path });
        continue;
      }
      let transcript = selectedPaths.get(id);
      if (!transcript || !existsSync(transcript)) transcript = (await savedSessions()).find((t) => t.id === id)?.path;
      if (transcript) refs.push({ id, live: false, transcript });
    }
    if (refs.length)
      return {
        message: {
          customType: "thread-references",
          content: `Pi sessions: ${JSON.stringify(refs)}`,
          display: false,
        },
      };
  });
}
