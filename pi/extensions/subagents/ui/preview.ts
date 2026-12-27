import { open } from "node:fs/promises";
import { getMarkdownTheme, parseSessionEntries, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { sessionFile } from "../runtime/runs.ts";
import { clean, line, type Run } from "./format.ts";

// Read only a bounded tail, never open the child's session for writing. Resuming
// a task appends to the same file, so don't include later turns in old runs.
async function history(file: string) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 512 * 1024);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    const entries = parseSessionEntries(buffer.toString("utf8", 0, bytesRead));
    return { entries, truncated: size > length };
  } finally {
    await handle.close();
  }
}

// Older jobs didn't record authors. Their initial assignment came from the parent.
function fromParent(run: Run) {
  return run.author ? run.author === "parent" : !run.resume;
}

export async function preview(r: Run, runs: Run[], theme: Theme) {
  const file = sessionFile(r);
  const tail = file ? await history(file).catch(() => undefined) : undefined;
  const markdown = getMarkdownTheme();
  const muted = (text: string) => new Text(clean(text), 0, 0, (content) => theme.fg("muted", content));
  const reply = (text: string) => new Markdown(clean(text), 0, 0, markdown);
  const lines: (Text | Markdown)[] = tail?.truncated ? [muted("… earlier history omitted")] : [];
  const assignments = runs.filter((job) => fromParent(job) && file && job.pulse?.file === file);
  const prompt = (text: string, parent: boolean) =>
    parent
      ? muted("parent › " + text)
      : new Markdown(
          clean(text),
          1,
          1,
          markdown,
          {
            color: (content) => theme.fg("userMessageText", content),
            bgColor: (content) => theme.bg("userMessageBg", content),
          },
          { preserveOrderedListMarkers: true, preserveBackslashEscapes: true },
        );
  let streaming = r.result ? undefined : r.pulse?.streaming;
  let lastAnswer = "";
  for (const e of tail?.entries ?? []) {
    if (e.type !== "message" || (r.result && Date.parse(e.timestamp) > r.result.ended)) continue;
    const m = e.message;
    if (m.role === "toolResult" && m.isError)
      lines.push(new Text(`! ${line(m.toolName)} failed`, 0, 0, (content) => theme.fg("warning", content)));
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.role === "assistant") {
      // The session file can be newer than the last heartbeat.
      if (m.timestamp === r.pulse?.timestamp) streaming = undefined;
      lastAnswer = m.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
    }
    // Pi stores both delegated prompts and human steering as user messages.
    // Match once within the originating run, even when later runs reuse its file.
    const time = Date.parse(e.timestamp);
    const assignment =
      m.role === "user"
        ? assignments.findIndex(
            (job) =>
              time >= job.started &&
              (!job.result || time <= job.result.ended) &&
              (typeof m.content === "string" ? m.content : m.content.find((c) => c.type === "text")?.text) ===
                job.prompt,
          )
        : -1;
    if (assignment >= 0) assignments.splice(assignment, 1);
    if (typeof m.content === "string") lines.push(prompt(m.content.slice(0, 5000), assignment >= 0));
    else
      for (const part of m.content) {
        if (part.type === "text" && part.text) {
          const text = part.text.slice(0, 5000);
          lines.push(m.role === "user" ? prompt(text, assignment >= 0) : reply(text));
        }
        if (part.type === "toolCall") {
          const path = part.arguments.path;
          lines.push(muted("→ " + part.name + (typeof path === "string" ? " " + truncateToWidth(line(path), 80) : "")));
        }
      }
  }
  if (!lines.length) lines.push(prompt(r.prompt, fromParent(r)));
  if (streaming) lines.push(reply(streaming));
  if (r.result?.text && r.result.text !== lastAnswer) lines.push(reply(r.result.text.slice(-6000)));
  return lines;
}
