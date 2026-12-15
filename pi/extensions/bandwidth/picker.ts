import { keyHint, rawKeyHint, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

export const modes = {
  Minimal: "1 short sentence",
  Brief: "Bullet outline",
  Medium: "Short paragraphs",
  Full: "Original",
};
export type Mode = keyof typeof modes;
const levels = Object.keys(modes) as Mode[];
const descriptions = { Minimal: "outcome only", Brief: "plain language", Medium: "explanation", Full: "no limit" };
const sample = {
  Minimal: "Fixed unexpected logouts, but the fix isn’t live yet.",
  Brief: "- Fixed unexpected logouts.\n  - Simultaneous requests now share one login renewal.\n  - All 42 tests passed.\n- The fix isn’t live yet.",
  Medium: "Fixed unexpected logouts. When several requests tried to renew your login at once, the first renewal invalidated the others. They now wait for one renewal and retry together.\n\nAll 42 tests passed, including a new test for simultaneous requests. The fix hasn’t been deployed.",
  Full: "Fixed a race in the API client’s 401 handler. Concurrent requests tried to refresh the same token. The first refresh rotated it, so the second failed and cleared the new session.\n\nThe client now shares one in-flight refresh promise per session. Callers await it and retry with the new token. A failed refresh still requires sign-in.\n\nAll 42 tests passed, including a regression test for two simultaneous 401 responses. I haven’t deployed the change.",
};

export type Previews = Record<Exclude<Mode, "Full">, string>;

function wrapPreview(text: string, width: number) {
  return text.split("\n").flatMap(line => {
    const prefix = /^ *(?:[-+*•]|\d+[.)]) +/.exec(line)?.[0];
    if (!prefix || prefix.length + 2 > width) return wrapTextWithAnsi(line, width);
    const indent = " ".repeat(prefix.length);
    return wrapTextWithAnsi(line.slice(prefix.length), width - prefix.length)
      .map((part, i) => (i === 0 ? prefix : indent) + part);
  });
}

export function pickBandwidth(ctx: ExtensionContext, active: Mode, original: string,
  load: (signal: AbortSignal) => Promise<Previews | undefined>) {
  return ctx.ui.custom<Mode | undefined>((tui, theme, keys, done) => {
    const controller = new AbortController();
    let previews: Previews | undefined;
    let loading = !!original;
    let index = levels.indexOf(active), offset = 0, limit = 0;
    if (original) {
      void load(controller.signal).catch(() => undefined).then(result => {
        if (controller.signal.aborted) return;
        previews = result;
        loading = false;
        tui.requestRender();
      });
    }

    return {
      dispose() { controller.abort(); },
      invalidate() {},
      handleInput(data: string) {
        if (isKeyRelease(data)) return;
        if (keys.matches(data, "tui.select.cancel")) return done(undefined);
        if (loading) return;
        if (keys.matches(data, "tui.select.confirm")) return done(levels[index]);
        if (matchesKey(data, "left") || matchesKey(data, "right")) {
          index = Math.max(0, Math.min(levels.length - 1, index + (matchesKey(data, "left") ? -1 : 1)));
          offset = 0;
        } else if (keys.matches(data, "tui.select.up")) offset = Math.max(0, offset - 1);
        else if (keys.matches(data, "tui.select.down")) offset = Math.min(limit, offset + 1);
        else return;
        tui.requestRender();
      },
      render(outer: number) {
        const rows = tui.terminal.rows;
        const framed = outer >= 42 && rows >= 11;
        const width = Math.max(1, outer - (framed ? 8 : 0));
        const mode = loading ? "Full" : levels[index];
        const border = (s: string) => theme.fg("border", s);
        const highlight = (s: string) => theme.fg("accent", theme.bold(s));
        const cell = (s: string, size = width) => {
          const line = truncateToWidth(s, size);
          return line + " ".repeat(size - visibleWidth(line));
        };
        const header: string[] = [];
        if (loading) {
          header.push(highlight("Generating previews…"));
        } else if (width >= 32 && rows >= 6) {
          const step = Math.floor(width / levels.length);
          const start = " ".repeat(Math.floor(step / 2));
          header.push(start + levels.map((_, i) => i === index ? highlight("●") : border("○")).join(border("─".repeat(step - 1))));
          header.push(levels.map((name, i) => {
            const label = (" ".repeat(Math.floor((step - name.length + 1) / 2)) + name).padEnd(step);
            return i === index ? highlight(label) : theme.fg("muted", label);
          }).join(""));
        } else header.push(highlight(`‹ ${mode} ›`));
        if (framed) header.push(border("─".repeat(width)));
        const example = !original || (mode !== "Full" && !previews);
        const label = example ? (original ? "Example (preview failed)" : "Example") : "Last reply";
        const budget = modes[mode];
        const detail = `${budget} · ${descriptions[mode]}`;
        const target = label.length + detail.length + 2 <= width ? detail : budget;
        if (rows >= 4) header.push(theme.fg("muted", label) + " ".repeat(Math.max(1, width - label.length - target.length)) + highlight(target));
        if (framed && rows >= 16) header.push("");
        const text = mode === "Full" ? original || sample.Full : previews?.[mode] ?? sample[mode];
        const clean = stripTerminalSequences(text).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, " ");
        const available = framed ? Math.round(rows * 0.8) - 4 : rows - 1;
        const height = Math.max(1, available - header.length);
        let lines = wrapPreview(clean, width);
        const scrollbar = lines.length > height && width > 3;
        if (scrollbar) lines = wrapPreview(clean, width - 2);
        limit = Math.max(0, lines.length - height);
        offset = Math.min(offset, limit);
        const thumb = Math.max(1, Math.floor(height * height / lines.length));
        const top = limit ? Math.round(offset * (height - thumb) / limit) : 0;
        const body = Array.from({ length: height }, (_, i) => {
          const line = lines[offset + i] ?? "";
          if (!scrollbar) return line;
          const bar = i >= top && i < top + thumb ? highlight("┃") : border("│");
          return cell(line, width - 2) + " " + bar;
        });
        const actions = keyHint("tui.select.confirm", "apply") + "  " + keyHint("tui.select.cancel", "cancel");
        const move = rawKeyHint("← →", "adjust") + (limit ? "  " + rawKeyHint("↑↓", "scroll") : "");
        const gap = width - visibleWidth(actions + move);
        const hint = loading ? keyHint("tui.select.cancel", "cancel") : gap > 0 ? move + " ".repeat(gap) + actions : actions;
        const content = [...header, ...body, ...(framed ? [border("─".repeat(width))] : []), hint];
        if (!framed) return content.slice(0, rows).map(s => cell(s));
        return [
          border(" ╭─ ") + highlight("Bandwidth") + border(" " + "─".repeat(outer - 16) + "╮ "),
          ...content.map(s => border(" │  ") + cell(s) + border("  │ ")),
          border(" ╰" + "─".repeat(outer - 4) + "╯ "),
        ];
      },
    };
  }, { overlay: true, overlayOptions: { anchor: "center", width: "76%", minWidth: 60 } });
}
