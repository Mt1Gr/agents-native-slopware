// Keep the enclosing formatting even when both endpoints are in the same text node.
export function selectedMarkdown(message: Element, range: Range, widget = false): string {
  function read(node: Node): string {
    if (!range.intersectsNode(node)) return "";
    if (node.nodeType === node.TEXT_NODE) {
      const text = (node.textContent ?? "").slice(
        node === range.startContainer ? range.startOffset : 0,
        node === range.endContainer ? range.endOffset : undefined,
      );
      if (!widget || !node.parentElement) return text;
      const style = getComputedStyle(node.parentElement);
      if (style.visibility !== "visible" || style.userSelect === "none") return "";
      return style.whiteSpace === "normal" || style.whiteSpace === "nowrap" ? text.replace(/[ \t\r\n]+/g, " ") : text;
    }
    const el = node as Element;
    if (
      node.nodeType !== node.ELEMENT_NODE ||
      el.matches("script,style,template,input,textarea,select,[inert],[hidden]")
    )
      return "";
    if (widget) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.contentVisibility === "hidden" || style.opacity === "0") return "";
    } else if (el.matches('button:not([data-mention-copy]),time,svg,[aria-hidden="true"],[data-transcript-note]'))
      return "";
    if (el.matches("details:not([open])")) {
      const summary = el.querySelector(":scope > summary");
      return summary ? read(summary) : "";
    }
    if (!widget && el.hasAttribute("data-mention-copy")) {
      const name = el.querySelector('[data-file-chip="name"]');
      return name ? read(name) : Array.from(el.childNodes, read).join("");
    }
    if (el.tagName === "BR") return "\n";
    const text = Array.from(el.childNodes, read).join("");
    if (!text.trim()) return text;
    switch (el.tagName) {
      case "STRONG":
      case "B":
      case "EM":
      case "I":
      case "DEL":
      case "S": {
        const mark = el.matches("strong,b") ? "**" : el.matches("em,i") ? "*" : "~~";
        return text.replace(text.trim(), (words) => `${mark}${words}${mark}`);
      }
      case "A": {
        const href = el.getAttribute("href");
        return href === null ? text : `[${text}](${/\s/.test(href) ? `<${href}>` : href})`;
      }
      case "PRE":
      case "CODE": {
        if (el.tagName === "CODE" && el.closest("pre")) return text;
        const block = el.tagName === "PRE";
        let fence = block ? "```" : "`";
        while (text.includes(fence)) fence += "`";
        const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
        return block ? `${fence}\n${text.replace(/\n$/, "")}\n${fence}\n\n` : `${fence}${pad}${text}${pad}${fence}`;
      }
      case "H1":
      case "H2":
      case "H3":
      case "H4":
      case "H5":
      case "H6":
        return `${"#".repeat(Number(el.tagName[1]))} ${text}\n\n`;
      case "P":
      case "SUMMARY":
        return `${text}\n\n`;
      case "BLOCKQUOTE":
        return `${text.trim().replace(/^/gm, "> ")}\n\n`;
      case "LI": {
        const list = el.parentElement;
        const mark =
          list?.tagName === "OL"
            ? `${Number(list.getAttribute("start") ?? 1) + Array.from(list.children).indexOf(el)}.`
            : "-";
        return `${mark} ${text.trim().replaceAll("\n", "\n  ")}\n`;
      }
      case "UL":
      case "OL":
        return `${el.parentElement?.tagName === "LI" ? "\n" : ""}${text}\n`;
      case "TD":
      case "TH":
        return `${text} | `;
      case "TR":
        return `| ${text.trim()}\n${el.querySelector("th") ? `|${" --- |".repeat(el.children.length)}\n` : ""}`;
      default:
        if (widget && ["block", "grid", "flex"].includes(getComputedStyle(el).display)) return `${text.trim()}\n\n`;
        return text;
    }
  }
  return read(message).trim();
}
