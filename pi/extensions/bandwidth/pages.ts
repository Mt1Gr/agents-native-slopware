import type { AssistantMessage } from "@earendil-works/pi-ai";
import { getMarkdownTheme, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Text, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";

export const pageInstructions = `Keep ordinary replies short. For a longer answer, write every page in this reply. Start with a short topic heading and put all warnings and required actions on page one. Apply the prose target per page, not to the whole answer.
For plans use numbered headings (## Proposal 1: Title, ## Proposal 2: Title, etc.). Keep each proposal, its rationale and alternatives together. Put <!-- pi:plan --> on its own line between proposals. For other long answers put <!-- pi:more --> between complete topics. Never split a table or code block. Pi handles navigation.`;

const pageType = "bandwidth-page";
type Reveal = { id: string; from: number; to: number };
type Answer = { pages: string[]; topic: string; shown: number };

export function splitPages(text: string, streaming = false): Answer | undefined {
  if (!/<!-- pi:|(?:plan|proposal) \d/i.test(text)) return;
  const pages: string[] = [];
  let fence = "", number = 0;
  let lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = "";
    }
    const marker = !fence && /^ {0,3}<!-- pi:(?:more|plan) -->\s*$/.test(line);
    const heading = !fence && /^(?:#{1,6} +)?(?:\*\*)?(?:plan|proposal) (\d+)(?=[:.)*]|$| +[-–—])/i.exec(line);
    if (heading && Number(heading[1]) !== ++number) return;
    if (marker || (heading && number > 1)) {
      const page = lines.join("\n").trim();
      if (page) pages.push(page);
      else if (marker && pages.length) return;
      lines = [];
      if (streaming && pages.length) break;
      if (marker) continue;
    }
    lines.push(line);
  }
  if (!pages.length || fence) return;
  if (!streaming) {
    pages.push(lines.join("\n").trim());
    if (!pages.at(-1) || (number && number !== pages.length)) return;
    for (let i = 1; i < pages.length; i++) {
      // Never cut a Markdown table in two, even at a model-supplied break.
      if (/\|[^\n]*$/.test(pages[i - 1]) && /^[^\n]*\|/.test(pages[i])) return;
    }
  }
  const title = stripTerminalSequences(pages[0].split("\n", 1)[0]).replace(/[\p{Cc}#*_`\[\]<>]/gu, "").trim();
  const topic = /^(plan|proposal) 1\b/i.test(title) ? "Proposals" : truncateToWidth(title, 32);
  return { pages, topic: topic || "Reply", shown: 1 };
}

function progress(answer: Answer, n: number) {
  return `${answer.topic} · ${n} of ${answer.pages.length}` + (n < answer.pages.length ? " · /more · /all" : "");
}

function singleText(message: AssistantMessage) {
  const blocks = message.content.filter(block => block.type === "text");
  if (message.stopReason === "stop" && blocks.length === 1) return blocks[0].text.trim();
}

export function pagination(pi: ExtensionAPI, enabled: () => boolean) {
  const answers = new Map<string, Answer>();
  // Pi supplies entry IDs on replay, but not for live Markdown components.
  const live = new Map<string, Answer>();
  let compact = false;

  function restore(ctx: ExtensionContext) {
    answers.clear();
    live.clear();
    compact = false;
    let selected = false;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === "custom" && entry.customType === "bandwidth") selected = entry.data !== "Full";
      if (entry.type === "message" && entry.message.role === "user") compact = selected;
      if (entry.type === "message" && entry.message.role === "assistant" && compact) {
        const text = singleText(entry.message);
        const answer = text && splitPages(text);
        if (answer) answers.set(entry.id, answer);
      }
      if (entry.type === "custom" && entry.customType === pageType) {
        const reveal = entry.data as Reveal;
        const answer = answers.get(reveal.id);
        if (answer) answer.shown = reveal.to;
      }
    }
  }
  pi.on("session_start", (_, ctx) => restore(ctx));
  pi.on("session_tree", (_, ctx) => restore(ctx));
  pi.on("before_agent_start", (_, ctx) => { compact = ctx.mode === "tui" && enabled(); });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    const text = singleText(message);
    if (!text) return;
    const answer = compact && splitPages(text);
    if (answer) live.set(text, answer);
    else live.delete(text);
  });
  pi.on("turn_end", ({ message, messageEntryId }) => {
    if (!compact || message.role !== "assistant") return;
    const text = singleText(message);
    const answer = text && live.get(text);
    if (answer) answers.set(messageEntryId, answer);
  });
  pi.registerMarkdownTransformer((text, { isStreaming, messageId }) => {
    if (isStreaming) {
      const answer = compact && splitPages(text, true);
      return answer ? `${answer.pages[0]}\n\n*Writing more…*` : text;
    }
    const answer = messageId ? answers.get(messageId) : live.get(text);
    return answer ? `${answer.pages[0]}\n\n*${progress(answer, 1)}*` : text;
  }, { messageTypes: ["assistant"] });

  pi.registerEntryRenderer<Reveal>(pageType, ({ data }, _, theme) => {
    if (!data) return;
    // /reload builds transcript components before session_start restores the branch.
    let view: Container | undefined;
    return {
      invalidate() { view = undefined; },
      render(width) {
        const answer = answers.get(data.id);
        if (!answer || data.to > answer.pages.length) return [];
        if (!view) {
          view = new Container();
          for (const page of answer.pages.slice(data.from, data.to)) {
            view.addChild(new Markdown(page, 1, 0, getMarkdownTheme(), undefined, { preserveOrderedListMarkers: true }));
          }
          view.addChild(new Text(theme.fg("muted", progress(answer, data.to)), 1, 0));
        }
        return view.render(width);
      },
    };
  });

  function unread() {
    return [...answers].filter(([, a]) => a.shown < a.pages.length).reverse();
  }
  function reveal(id: string, answer: Answer, all: boolean) {
    const from = answer.shown;
    answer.shown = all ? answer.pages.length : from + 1;
    pi.appendEntry<Reveal>(pageType, { id, from, to: answer.shown });
  }
  for (const name of ["more", "all"]) {
    pi.registerCommand(name, {
      description: name === "more" ? "Show the next unread page" : "Show the rest of the current answer",
      async handler(_, ctx) {
        const [current, previous] = unread();
        if (!current) return ctx.ui.notify(ctx.isIdle() ? "No unread pages." : "Wait for the reply to finish.", "info");
        reveal(...current, name === "all");
        if (previous && current[1].shown === current[1].pages.length) ctx.ui.notify(`Resume ${progress(previous[1], previous[1].shown)}`, "info");
      },
    });
  }
  pi.on("input", (event, ctx) => {
    if (event.source !== "interactive" || !/^(accept|implement)$/i.test(event.text.trim())) return;
    if (compact && !ctx.isIdle()) {
      ctx.ui.notify("Wait for the reply to finish before approving.", "warning");
      return { action: "handled" };
    }
    // A model can use ordinary page breaks inside a plan.
    const remaining = unread();
    if (!remaining.length) return;
    for (const [id, answer] of remaining) reveal(id, answer, true);
    ctx.ui.notify(`Review the remaining pages, then type ${event.text.trim()} again to confirm.`, "warning");
    return { action: "handled" };
  });
}
