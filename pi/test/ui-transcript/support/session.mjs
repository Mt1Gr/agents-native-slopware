import assert from "node:assert/strict";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sandbox, until } from "../../subagents/support/pi.mjs";

export const preview = resolve(import.meta.dirname, "../../../extensions/ui-transcript/index.ts");

export async function session(t, { fixture = false, fullscreen = false, stock = false, settings = {} } = {}) {
  const extensions = stock ? [] : [preview];
  if (fixture) {
    const path = resolve(import.meta.dirname, "../fixture.ts");
    if (fixture === "last") extensions.push(path);
    else extensions.unshift(path);
  }
  const pi = await sandbox(t, {
    subagents: false,
    extensions,
    prompt: "Check the project.",
    settings: {
      theme: "dark",
      hideThinkingBlock: true,
      tuiMode: fullscreen ? "fullscreen" : "regular",
      codemode: { mode: "only" },
      ...settings,
    },
  });
  const tm = (...a) => pi.tm("parent", ...a);
  const press = (...keys) => tm("send-keys", ...keys);
  const resize = (w, h = 70) => tm("resize-window", "-x", String(w), "-y", String(h));
  resize(100);
  const pane = () => tm("capture-pane", "-p");
  const see = (pattern, label) => {
    let text;
    return until(String(pattern), () => {
      text = pane();
      if (!pattern.test(text)) return;
      if (label && process.env.EVIDENCE) {
        const dir = resolve(process.env.EVIDENCE, "cases");
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, label + ".txt"), text);
        writeFileSync(resolve(dir, label + ".ansi"), tm("capture-pane", "-eNp"));
      }
      return text;
    }).catch((error) => {
      // The sandbox's truncated tail can omit the disclosure above a tall result.
      if (text) t.diagnostic(`Last frame waiting for ${pattern}:\n${text}`);
      throw error;
    });
  };
  let q = pi.start;
  async function call(code, notice) {
    q.call("codemode", { code });
    q = notice ? await pi.input(notice) : await pi.tool();
    return q.input;
  }
  const entries = () =>
    readFileSync(globSync(pi.dir + "/sessions/**/*" + pi.id + ".jsonl")[0], "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
  async function prompt(text) {
    press(text, "Enter");
    q = await pi.input(text);
  }
  function click(pattern, first = false) {
    // The sandbox trims leading whitespace. Count from the footer instead.
    const lines = pane().split("\n").reverse();
    const offset = first
      ? lines.findLastIndex((line) => pattern.test(line))
      : lines.findIndex((line) => pattern.test(line));
    assert.ok(offset >= 0);
    const y = Number(tm("display-message", "-p", "#{pane_height}")) - offset;
    press("-l", `\x1b[<0;5;${y}M\x1b[<0;5;${y}m`);
  }
  return {
    pi,
    tm,
    press,
    resize,
    pane,
    see,
    call,
    entries,
    prompt,
    click,
    get request() {
      return q;
    },
  };
}
