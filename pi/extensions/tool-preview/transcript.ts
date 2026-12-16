import { AssistantMessageComponent, ToolExecutionComponent, type ExtensionUIContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, ScrollView, Spacer, foregroundAnsi, mixColors, parseColor, truncateToWidth, wrapTextWithAnsi, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";

import { mcpName, type Activity } from "./summary.ts";

export type Row = Activity & {
  branch?: string;
  standalone?: boolean;
  failures: number;
  saved?: string;
  label?: Component["render"];
  detail?: { view: Component; includesTitle: boolean };
  group?: Row[];
  open?: boolean;
  globalExpanded?: boolean;
  host?: ToolExecutionComponent;
};

// Branches include pre-styled headers from Pi. Fade their normal foregrounds
// together, leaving status colors and the expanded output alone.
export function quietBranch(theme: Theme, text: string) {
  const background = parseColor(theme.appearance === "light" ? "#ffffff" : "#000000");
  const tokens = ["dim", "muted", "toolTitle", "accent"] as const;
  return text.replace(/\x1b\[(?:38;[25];[\d;]+|3[0-7]|9[0-7])m(?:\x1b\[2m)?/g, ansi => {
    const token = tokens.find(key => theme.getFgAnsi(key) === ansi);
    if (!token) return ansi;
    return foregroundAnsi(mixColors(theme.colors[token], background, 0.45, "srgb"), theme.getColorMode());
  });
}

export function branchLines(label: string, branch: string, theme: Theme, pad: number, width: number, open = false) {
  const room = Math.max(1, width - 2 * pad - 7);
  const prefix = " ".repeat(pad + 2);
  return wrapTextWithAnsi(label, room).map((text, i) => {
    const guide = i ? "│    " : `${branch}─ ${open ? "▾" : "▸"} `;
    const line = prefix + theme.fg("dim", guide) + text;
    return truncateToWidth(open ? line : quietBranch(theme, line), width);
  });
}

// Pi's self-rendered tools hard-code a leading blank line and subtract it
// from mouse coordinates. Drop both offsets together for sibling branches.
function attach(host: ToolExecutionComponent, row: Row) {
  if (row.host === host) return;
  row.host = host;
  const render = host.render.bind(host);
  const mouse = host.handleMouse.bind(host);
  let joined = false;
  host.render = width => {
    const lines = render(width);
    joined = row.branch === "├" && lines[0] === "";
    return joined ? lines.slice(1) : lines;
  };
  host.handleMouse = event => mouse(joined ? {...event, y:event.y + 1, height:event.height + 1} : event);
}

// Pi 1.10 doesn't expose transcript order or the host of a renderer. Only
// group recognized rows: a notice, compaction or unknown renderer ends a run.
function rowFor(child: Component): Row | undefined {
  if (!(child instanceof ToolExecutionComponent) || typeof child.setExpanded !== "function") return;
  return Reflect.get(child, "rendererState")?.toolPreviewRow;
}

function actionKind(name: string) {
  const server = mcpName.exec(name)?.[1];
  return server ? `mcp:${server}` : name;
}

function groupKind({tasks, actions}: Row) {
  if (tasks) return "tasks";
  if (!actions?.length) return;
  // A mixed Code Mode result owns one output and cannot be split.
  const kind = actionKind(actions[0].name);
  if (actions.every(a => actionKind(a.name) === kind)) return kind;
}

function groupRows(children: Component[]) {
  let run: Row[] = [];
  let kind: string | undefined;
  let joined = false;
  function finish() {
    if (run.length > 1) {
      const open = run.some(row => row.open);
      for (const row of run) {
        row.group = run;
        row.open = open;
      }
    }
    run = [];
    kind = undefined;
  }
  for (const child of children) {
    if (child instanceof AssistantMessageComponent) {
      if (Reflect.get(child, "hasToolCalls") && Reflect.get(child, "hiddenThinkingLabel") === "Thinking..." &&
          typeof child.setHiddenThinkingLabel === "function") {
        child.setHiddenThinkingLabel("");
      }
      if (child.children.every(c => c instanceof Container && !c.children.length)) continue;
      const body = child.children[0];
      if (body instanceof Container && body.children[0] instanceof Spacer && body.children[1] instanceof Markdown) {
        body.children[0].setLines(joined ? 0 : 1);
      }
    }
    if (child instanceof Container && child.children[0] instanceof Spacer) {
      const incoming = Reflect.get(child, "customComponent")?.toolPreviewMessage;
      if (incoming) {
        finish();
        incoming.branch = incoming.expanded ? undefined : joined ? "├" : "┌";
        child.children[0].setLines(incoming.branch === "├" ? 0 : 1);
        joined = !incoming.expanded;
        continue;
      }
    }
    const row = rowFor(child);
    if (row && child instanceof ToolExecutionComponent) {
      attach(child, row);
      row.group = undefined;
      row.branch = undefined;
      if (row.actions || row.tasks || row.standalone) {
        const key = groupKind(row);
        const previous = run.at(-1)?.wait;
        if (!key || key !== kind || (previous && row.wait && previous.key !== row.wait.key)) finish();
        kind = key;
        row.branch = joined ? "├" : "┌";
        joined = true;
        run.push(row);
        continue;
      }
    }
    finish();
    joined = false;
  }
  finish();
}

export function mountTranscript(ui: ExtensionUIContext) {
  let terminal: TUI | undefined;
  ui.setWidget("tool-preview", tui => {
    terminal = tui;
    const document = tui.children[0];
    if (!(document instanceof Container)) return new Container();
    // Scan before layout, including when a message precedes the first tool.
    const scan = {
      invalidate() {},
      render() {
        for (const section of document.children) {
          if (section instanceof Container && section.children.some(c => rowFor(c) || Reflect.get(c, "customComponent")?.toolPreviewMessage)) {
            groupRows(section.children);
          }
        }
        return [];
      },
    };
    document.children.unshift(scan);
    return {render: () => [], invalidate() {}, dispose: () => document.removeChild(scan)};
  });
  return terminal;
}

export function anchor(tui: TUI | undefined, event: TuiMouseEvent, added: number) {
  if (tui?.mode !== "fullscreen") return;
  const primary = Reflect.get(tui, "getPrimaryScrollView");
  if (typeof primary !== "function") return;
  const scroll = primary.call(tui);
  if (!(scroll instanceof ScrollView)) return;
  // Freeze follow-end before layout grows. Keep the disclosure visible even
  // when the output alone is taller than the viewport.
  scroll.scrollTo(scroll.scrollTop, {disableFollow:true});
  tui.renderNow();
  const y = Math.max(0, event.screenY - event.y);
  const shift = Math.min(y, Math.max(0, y + added + 2 - scroll.viewportHeight));
  scroll.scrollTo(scroll.scrollTop + shift);
}
