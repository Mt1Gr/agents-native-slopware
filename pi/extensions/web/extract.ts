import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { WebError } from "./http.ts";
import { cleanText, cleanUrl, clip } from "./providers.ts";

export type Extracted = { title: string; markdown: string };

function safeCharacters(text: string) {
  // Keep LF and tab (code indentation), but not terminal control sequences.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Discard control bytes in extracted text.
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function extractPage(body: string, contentType: string, url: string): Extracted {
  if (!/html/i.test(contentType) && !/^\s*(?:<!doctype html|<html[\s>])/i.test(body)) {
    const markdown = safeCharacters(body).trim();
    if (!markdown) throw new WebError("empty", "Page contains no readable text");
    return {
      title: clip(new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? new URL(url).hostname, 180),
      markdown,
    };
  }
  const { document } = parseHTML(/<html[\s>]/i.test(body) ? body : `<html><head></head><body>${body}</body></html>`);
  const title = clip(
    cleanText(document.title || document.querySelector("h1")?.textContent || new URL(url).hostname),
    180,
  );
  for (const node of document.querySelectorAll(
    "script,style,noscript,template,svg,canvas,iframe,object,embed,form,button,input,select,textarea,nav,[role=navigation],[role=banner],[role=contentinfo],body > header,body > footer,[hidden],[aria-hidden=true],.sidebar,.toc,.table-of-contents,#toc,.code-example .example-header",
  ))
    node.remove();
  for (const node of document.querySelectorAll("a[href]")) {
    if (
      !node.textContent?.trim() ||
      (node.closest("h1,h2,h3,h4,h5,h6") && /^[#¶§]$/.test(node.textContent?.trim() ?? ""))
    ) {
      node.remove();
      continue;
    }
    const href = node.getAttribute("href") ?? "";
    const resolved = (() => {
      try {
        return cleanUrl(new URL(href, url).href);
      } catch {
        return undefined;
      }
    })();
    node.removeAttribute("title");
    // Same-page cross-references add long URLs to API signatures without adding evidence.
    if (!resolved || resolved.replace(/#.*$/, "") === url.replace(/#.*$/, "")) node.removeAttribute("href");
    else node.setAttribute("href", resolved);
  }
  for (const node of document.querySelectorAll("img")) node.remove();
  const candidates = [...document.querySelectorAll("main,[role=main],article")]
    .filter((node) => (node.textContent?.trim().length ?? 0) > 120)
    .sort((a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0));
  const primary = candidates[0];
  // Semantic main content is safer for API references than Readability, which can discard code-heavy sections.
  const article = primary
    ? undefined
    : new Readability(document.cloneNode(true) as unknown as Document, {
        charThreshold: 100,
        keepClasses: true,
      }).parse();
  const html = primary?.innerHTML ?? article?.content ?? document.body?.innerHTML ?? "";
  const converter = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  converter.use(gfm);
  converter.addRule("inline-code", {
    filter: (node) => node.nodeName === "CODE" && node.parentNode?.nodeName !== "PRE",
    replacement: (_content, node) => {
      const text = safeCharacters(node.textContent ?? "").replace(/\n/g, " ");
      const fence = "`".repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((part) => part.length)) + 1);
      const padding = text.startsWith("`") || text.endsWith("`") ? " " : "";
      return fence + padding + text + padding + fence;
    },
  });
  converter.addRule("code-block", {
    filter: "pre",
    replacement: (_content, node) => {
      const code = node.querySelector("code") ?? node;
      const language =
        (code.getAttribute("class") ?? node.getAttribute("class") ?? "").match(
          /(?:language-|lang-|brush:\s*)([a-zA-Z0-9_+-]+)/,
        )?.[1] ?? "";
      const text = safeCharacters(code.textContent ?? "").replace(/\n$/, "");
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((part) => part.length));
      const fence = "`".repeat(longest + 1);
      return `\n\n${fence}${language}\n${text}\n${fence}\n\n`;
    },
  });
  const markdown = safeCharacters(converter.turndown(html))
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  if (
    !markdown ||
    (/^(just a moment|access denied|attention required|verify you are human)/i.test(title) && markdown.length < 4000)
  )
    throw new WebError(
      "empty",
      "Page is blocked or contains no readable text. Try another source from web_search; JavaScript and CAPTCHA solving are not supported.",
    );
  return { title, markdown };
}

type Passage = { text: string; heading: string; index: number };

/** Paragraph passages, with fenced code kept intact and the nearest heading carried forward. */
function passages(markdown: string, size: number): Passage[] {
  const result: Passage[] = [];
  let heading = "";
  const headings: string[] = [];
  let buffer: string[] = [];
  let fence = "";
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) result.push({ text, heading, index: result.length });
    buffer = [];
  };
  for (const line of markdown.split("\n")) {
    const match = line.match(/^\s*(`{3,}|~{3,})/);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = "";
    }
    const section = !fence ? line.match(/^(#{1,6})\s/) : undefined;
    if (section) {
      flush();
      headings.length = section[1].length;
      headings[section[1].length - 1] = line.trim();
      // The enclosing API name must follow generic subheadings such as "Examples".
      heading = headings.filter(Boolean).slice(-2).join("\n");
      continue;
    }
    if (!fence && !line.trim()) {
      flush();
      continue;
    }
    buffer.push(line);
  }
  flush();
  // Bound individual passages too: otherwise a match at the end of a giant paragraph/code
  // block would select that block but the character budget would only expose its beginning.
  const bounded = result.flatMap((item) => {
    const code = item.text.match(/^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n\1$/);
    const source = code?.[3] ?? item.text;
    if (source.length <= size) return [item];
    const chunks: Passage[] = [];
    for (let start = 0; start < source.length; ) {
      const end = Math.min(source.length, start + size);
      const boundary =
        end === source.length ? end : Math.max(source.lastIndexOf("\n", end), source.lastIndexOf(" ", end));
      const stop = boundary > start + size * 0.7 ? boundary : end;
      const part = source.slice(start, stop).trim();
      chunks.push({ ...item, text: code ? `${code[1]}${code[2]}\n${part}\n${code[1]}` : part });
      if (stop === source.length) break;
      start = Math.max(start + 1, stop - 120);
    }
    return chunks;
  });
  // Keep parameter lists with their API description instead of repeating the heading per sentence.
  return bounded.reduce<Passage[]>((grouped, item) => {
    const previous = grouped.at(-1);
    if (previous && previous.heading === item.heading && previous.text.length + item.text.length < size) {
      previous.text += "\n\n" + item.text;
      return grouped;
    }
    grouped.push({ ...item, index: grouped.length });
    return grouped;
  }, []);
}

const stopWords = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "how",
  "what",
  "does",
  "are",
  "can",
  "you",
  "please",
  "about",
  "into",
  "when",
]);

function terms(text: string) {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}_$.-]{2,}/gu) ?? [])].filter((word) => !stopWords.has(word));
}

function closeFence(text: string, budget: number) {
  if (text.length <= budget) return text;
  const prefix = text.slice(0, Math.max(0, budget - 32)).replace(/[\uD800-\uDBFF]$/, "");
  let open = "";
  for (const line of prefix.split("\n")) {
    const match = line.match(/^\s*(`{3,}|~{3,})/);
    if (!match) continue;
    if (!open) open = match[1];
    else if (match[1][0] === open[0] && match[1].length >= open.length) open = "";
  }
  return prefix + (open ? `\n${open}` : "") + "\n[… clipped …]";
}

export type Selection = { content: string; selection: "full" | "head" | "query"; matched?: boolean };

export function selectContent(markdown: string, budget = 8000, query?: string): Selection {
  if (!Number.isInteger(budget) || budget < 1000 || budget > 20000)
    throw new Error("maxChars must be between 1000 and 20000");
  if (query !== undefined && (!query.trim() || query.length > 500))
    throw new Error("query must contain 1–500 characters");
  const words = query ? terms(query) : [];
  if (!words.length) {
    if (markdown.length <= budget) return { content: markdown, selection: "full" };
    return { content: closeFence(markdown, budget), selection: "head" };
  }
  const items = passages(markdown, Math.max(500, Math.min(1600, budget - 300)));
  const frequencies = words.map(
    (word) => items.filter((item) => (item.heading + "\n" + item.text).toLowerCase().includes(word)).length,
  );
  const ranked = items
    .map((item) => {
      const lower = item.text.toLowerCase();
      const heading = item.heading.toLowerCase();
      const score = words.reduce((sum, word, index) => {
        const weight = Math.log(1 + items.length / (1 + frequencies[index]));
        return sum + weight * ((lower.includes(word) ? 1 : 0) + (heading.includes(word) ? 2 : 0));
      }, 0);
      return { ...item, score: score / (1 + item.text.length / 4000) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (!ranked.length) return { content: closeFence(markdown, budget), selection: "head", matched: false };
  const selected: Passage[] = [];
  let remaining = budget;
  for (const item of ranked) {
    if (remaining < 500 || item.score < ranked[0].score * 0.55) break;
    const text = item.heading && !item.text.startsWith(item.heading) ? `${item.heading}\n\n${item.text}` : item.text;
    const clipped = closeFence(text, remaining - 24);
    selected.push({ ...item, text: clipped });
    remaining -= clipped.length + 24;
  }
  let lastHeading = "";
  let lastIndex = -2;
  const content = selected
    .sort((a, b) => a.index - b.index)
    .map((item, index) => {
      const text =
        item.heading === lastHeading && item.text.startsWith(item.heading)
          ? item.text.slice(item.heading.length).trimStart()
          : item.text;
      const separator = index === 0 ? "" : item.index === lastIndex + 1 ? "\n\n" : "\n\n[…]\n\n";
      lastHeading = item.heading;
      lastIndex = item.index;
      return separator + text;
    })
    .join("");
  return { content, selection: "query", matched: true };
}
