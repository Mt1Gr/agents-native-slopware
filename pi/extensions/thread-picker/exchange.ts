import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import {
  parseSessionEntries,
  parseSkillBlock,
  type ExtensionAPI,
  type FileEntry,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { line } from "../../tui/text.ts";

export type Exchange = { question: string; answer: string };
export type Thread = {
  id: string;
  title: string;
  project: string;
  branch?: string;
  path?: string;
  modified: number;
  writing?: boolean;
  exchange?: Exchange;
};

export function text(message: Extract<SessionEntry, { type: "message" }>["message"]) {
  if (message.role !== "user" && message.role !== "assistant") return "";
  return typeof message.content === "string"
    ? message.content
    : message.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
}

export function questionText(input: string) {
  const skill = parseSkillBlock(input);
  const prompt = skill ? skill.userMessage || `$${skill.name}` : input;
  return line(prompt.slice(0, 2000)) || "[Attachment]";
}

function latest(entries: FileEntry[]) {
  const exchange: Exchange = { question: "", answer: "" };
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") {
      exchange.question = questionText(text(entry.message));
      break;
    }
    if (!exchange.answer) exchange.answer = line(text(entry.message).slice(-5000));
  }
  return exchange;
}

// Read only the selected transcript's tail, following parents across forks.
export async function savedExchange(path: string) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const length = Math.min(size, 512 * 1024);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, size - length);
    const entries = parseSessionEntries(buffer.toString("utf8", 0, bytesRead));
    let parent: string | null | undefined;
    const branch: SessionEntry[] = [];
    for (const entry of entries.reverse()) {
      if (entry.type === "session" || (parent !== undefined && entry.id !== parent)) continue;
      branch.push(entry);
      parent = entry.parentId;
      if (entry.type === "message" && entry.message.role === "user") break;
    }
    return latest(branch.reverse());
  } finally {
    await file.close();
  }
}

// A streaming reply isn't in the session file yet. Publish a bounded snapshot
// atomically alongside the existing PID metadata, never persisting --no-session text.
export function publish(pi: ExtensionAPI, marker: string) {
  let current: Thread | undefined;
  let timer: NodeJS.Timeout | undefined;
  let partial = "";
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!current) return;
    const snapshot = JSON.stringify(current);
    try {
      writeFileSync(marker + ".tmp", snapshot, { mode: 0o600 });
      renameSync(marker + ".tmp", marker);
    } catch {
      // A preview is optional. Retry on the next update, even outside Pi's event handlers.
      try {
        unlinkSync(marker + ".tmp");
      } catch {
        /* Missing or still unwritable. */
      }
    }
  }
  pi.on("session_info_changed", ({ name }) => {
    if (!current) return;
    current.title = line(name) || "New session";
    flush();
  });
  pi.on("message_start", ({ message }) => {
    if (!current) return;
    partial = "";
    if (message.role !== "user") return;
    if (current.exchange) {
      const question = questionText(text(message));
      if (current.title === "New session") current.title = question.slice(0, 200);
      current.exchange = { question, answer: "" };
    }
    current.writing = true;
    current.modified = Date.now();
    flush();
  });
  pi.on("message_update", ({ assistantMessageEvent: event }) => {
    if (!current?.exchange || event.type !== "text_delta") return;
    partial = (partial + event.delta).slice(-5000);
    current.modified = Date.now();
    timer ??= setTimeout(() => {
      if (!current?.exchange) return;
      current.exchange.answer = line(partial);
      current.writing = true;
      flush();
    }, 150);
  });
  pi.on("message_end", ({ message }) => {
    if (!current || message.role !== "assistant") return;
    if (current.exchange) {
      current.exchange.answer = line(text(message).slice(-5000)) || current.exchange.answer;
    }
    current.writing = message.stopReason === "toolUse";
    current.modified = Date.now();
    flush();
  });
  pi.on("session_tree", (_, ctx) => {
    if (!current?.exchange) return;
    current.exchange = latest(ctx.sessionManager.getBranch());
    flush();
  });
  pi.on("agent_end", () => {
    if (!current?.writing) return;
    current.writing = false;
    flush();
  });
  pi.on("session_shutdown", () => {
    clearTimeout(timer);
    timer = undefined;
    current = undefined;
  });
  return (thread: Thread, branch: SessionEntry[]) => {
    current = thread;
    if (thread.path) thread.exchange = latest(branch);
    flush();
  };
}
