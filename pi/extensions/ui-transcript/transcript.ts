import {
  AssistantMessageComponent,
  CustomMessageComponent,
  type ExtensionUIContext,
  type Theme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  ScrollView,
  Spacer,
  Text,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";

import { branchLines, type MessageBranch, messageBranch } from "../../tui/branch.ts";
import { line } from "../../tui/text.ts";
import type { Activity } from "./summary.ts";

export type Row = Activity & {
  branch?: "first" | "joined";
  standalone?: boolean;
  saved?: string;
  label?: Component["render"];
  detail?: { view: Component; includesTitle: boolean };
  group?: Row[];
  open?: boolean;
  globalExpanded?: boolean;
  host?: ToolExecutionComponent;
};

// Pi's self-rendered tools hard-code a leading blank line and subtract it
// from mouse coordinates. Drop both offsets together for sibling branches.
function attach(host: ToolExecutionComponent, row: Row) {
  if (row.host === host) return;
  row.host = host;
  const render = host.render.bind(host);
  const mouse = host.handleMouse.bind(host);
  let joined = false;
  host.render = (width) => {
    const lines = render(width);
    // Pi appends graphics after the self-rendered body, even when collapsed.
    // Keep its leading spacer and body; expansion restores the original output.
    if (row.branch && row.standalone) {
      const height = Reflect.get(host, "selfRenderHeight");
      if (typeof height === "number" && lines.length > height + 1) lines.length = height + 1;
    }
    joined = row.branch === "joined" && lines[0] === "";
    return joined ? lines.slice(1) : lines;
  };
  host.handleMouse = (event) => mouse(joined ? { ...event, y: event.y + 1, height: event.height + 1 } : event);
}

// Pi 1.10 doesn't expose transcript order or the host of a renderer. Only
// group recognized rows: a notice, compaction or unknown renderer ends a run.
function rowFor(child: Component): Row | undefined {
  if (!(child instanceof ToolExecutionComponent) || typeof child.setExpanded !== "function") return;
  const state = Reflect.get(child, "rendererState");
  if (state?.toolPreviewView) return state.toolPreviewRow;
}

type Host = Component & { setExpanded(expanded: boolean): void };
type Block = { host: Host; kind: "tool" | "messages" | "entries"; name: string };
// Expanded renderers may return a different component. Keep the header that
// opened them until the user closes it or Pi resets expansion with Ctrl+O.
const opened = new WeakMap<Component, Block>();

// Pi has no severity or interaction contract for third-party renderers.
// Only fold known text views, and respect both structured and visible notices.
export function passiveOutput(theme: Theme, views: Component[], details: unknown, labels: unknown[], failed = false) {
  if (views.some((v) => v.handleMouse || v.handleInput || !(v instanceof Text))) return false;
  const data = details && typeof details === "object" ? (details as Record<string, unknown>) : {};
  if (
    data.isError ||
    data.error ||
    data.warning ||
    data.requiresApproval ||
    data.fullOutputPath ||
    data.fullOutputError
  )
    return false;
  // A failure badge covers ordinary errors, never prompts or warnings.
  const attention = /warn|approv|confirm|permission|alert|attention|notice|⚠/i;
  const signals = [
    ...labels,
    data.level,
    data.severity,
    data.status,
    data.type,
    data.kind,
    ...views.map((v) => Reflect.get(v, "text")),
  ];
  return !signals.some(
    (s) =>
      typeof s === "string" &&
      (attention.test(s) ||
        s.includes(theme.getFgAnsi("warning")) ||
        (!failed && (/error|fail|✗/i.test(s) || s.includes(theme.getFgAnsi("error"))))),
  );
}

// Pi exports CustomMessageComponent but not CustomEntryComponent. Only accept
// Pi's rendered entry shape, never arbitrary widgets with a customType.
function passiveBlock(host: Component, selfFramed: Set<string>, theme: Theme): Block | undefined {
  if (!(host instanceof Container) || !("setExpanded" in host) || typeof host.setExpanded !== "function") return;
  if (Reflect.get(host, host instanceof ToolExecutionComponent ? "expanded" : "_expanded")) return opened.get(host);
  opened.delete(host);
  let kind: Block["kind"];
  let name: string;
  let data: { truncation?: { truncated?: boolean } } | undefined;
  let content: unknown;
  let views: Component[];
  if (host instanceof ToolExecutionComponent) {
    name = Reflect.get(host, "toolName");
    if (!selfFramed.has(name) || Reflect.get(host, "isPartial") !== false || rowFor(host)) return;
    const result = Reflect.get(host, "result");
    if (!result || result.isError || !Array.isArray(result.content)) return;
    kind = "tool";
    data = result.details;
    content = result.content;
    views = [Reflect.get(host, "callRendererComponent"), Reflect.get(host, "resultRendererComponent")];
    if (views.some((v) => !v)) return;
  } else {
    const message = host instanceof CustomMessageComponent;
    const record = Reflect.get(host, message ? "message" : "entry");
    if (!record || (!message && (record.type !== "custom" || typeof Reflect.get(host, "hasContent") !== "function")))
      return;
    kind = message ? "messages" : "entries";
    name = record.customType;
    data = message ? record.details : record.data;
    content = record.content;
    const view = Reflect.get(host, "customComponent");
    if (!view && (!message || Reflect.get(host, "customRenderer"))) return;
    views = view ? [view] : [];
  }
  if (typeof name !== "string" || !name || data?.truncation?.truncated) return;
  if (Array.isArray(content) && content.some((c) => c.type !== "text")) return;
  const body = Array.isArray(content) ? content.map((c) => c.text).join(" ") : content;
  if (!passiveOutput(theme, views, data, [name, body])) return;
  return { host: host as Host, kind, name };
}

// Keep every host in its original slot. Pi still owns rebuilding the content
// on expansion, invalidation and Ctrl+O, including each renderer's state.
function fold(blocks: Block[], tui: TUI, ui: ExtensionUIContext, undo: (() => void)[]) {
  if (blocks.length < 2 || ui.getToolsExpanded()) return;
  const { host: first, name, kind } = blocks[0];
  const title = `${line(name)} × ${blocks.length}${kind === "tool" ? "" : ` ${kind}`}`;
  const open = blocks.some(({ host }) => opened.has(host));
  for (const block of blocks) {
    const { host } = block;
    // A new sibling or Pi's native body click can leave one member collapsed.
    if (open && !opened.has(host)) {
      opened.set(host, block);
      host.setExpanded(true);
    }
    if (open && host !== first) continue;
    const { render, handleMouse } = host;
    undo.push(() => {
      host.render = render;
      host.handleMouse = handleMouse;
    });
    if (host !== first) {
      host.render = () => [];
      continue;
    }
    let headerHeight = 0;
    host.render = (width) => {
      const header = branchLines(
        ui.theme.fg("muted", title),
        ui.theme,
        Reflect.get(host, "outputPad") ?? 1,
        width,
        open,
      );
      headerHeight = header.length + 1;
      return ["", ...header, ...(open ? render.call(host, width) : [])];
    };
    host.handleMouse = (event) => {
      if (event.y >= headerHeight)
        return handleMouse?.call(host, { ...event, y: event.y - headerHeight, height: event.height - headerHeight });
      if (event.y < 1 || event.button !== "left") return;
      if (event.type === "press") return { handled: true };
      if (event.type !== "click") return;
      for (const block of blocks) {
        if (!open) opened.set(block.host, block);
        block.host.setExpanded(!open);
      }
      if (!open) anchor(tui, event, blocks.length);
      return { handled: true };
    };
  }
}

function groupRows(
  children: Component[],
  selfFramed: Set<string>,
  tui: TUI,
  ui: ExtensionUIContext,
  undo: (() => void)[],
) {
  let run: Row[] = [];
  let blocks: Block[] = [];
  let joined = false;
  function finish() {
    if (run.length > 1 || (run[0]?.failure && run[0].actions?.length)) {
      const open = run.some((row) => row.open);
      for (const row of run) {
        row.group = run;
        row.open = open;
      }
    }
    run = [];
  }
  for (const child of children) {
    if (child instanceof AssistantMessageComponent) {
      if (
        Reflect.get(child, "hasToolCalls") &&
        Reflect.get(child, "hiddenThinkingLabel") === "Thinking..." &&
        typeof child.setHiddenThinkingLabel === "function"
      ) {
        child.setHiddenThinkingLabel("");
      }
      if (child.children.every((c) => c instanceof Container && !c.children.length)) continue;
    }
    const block = passiveBlock(child, selfFramed, ui.theme);
    if (blocks.length && (block?.kind !== blocks[0].kind || block?.name !== blocks[0].name)) {
      fold(blocks, tui, ui, undo);
      blocks = [];
    }
    if (block) {
      finish();
      blocks.push(block);
      joined = false;
      continue;
    }
    if (child instanceof CustomMessageComponent && child.children[0] instanceof Spacer) {
      const incoming: MessageBranch | undefined = Reflect.get(child, "customComponent")?.[messageBranch];
      if (typeof incoming?.expanded === "boolean") {
        finish();
        incoming.branch = !incoming.expanded;
        child.children[0].setLines(incoming.branch && joined ? 0 : 1);
        joined = !incoming.expanded;
        continue;
      }
    }
    const row = rowFor(child);
    if (row && child instanceof ToolExecutionComponent) {
      attach(child, row);
      row.group = undefined;
      row.branch = undefined;
      if (row.actions || row.tasks || row.failure || row.standalone) {
        row.branch = joined ? "joined" : "first";
        joined = true;
        if (row.actions || row.tasks || row.failure) run.push(row);
        else finish();
        continue;
      }
    }
    finish();
    joined = false;
  }
  finish();
  fold(blocks, tui, ui, undo);
}

export function mountTranscript(ui: ExtensionUIContext, selfFramed: Set<string>) {
  let terminal: TUI | undefined;
  ui.setWidget("ui-transcript", (tui) => {
    terminal = tui;
    const document = tui.children[0];
    if (!(document instanceof Container)) return new Container();
    // Scan before layout, including when a message precedes the first tool.
    const undo: (() => void)[] = [];
    const reset = () => {
      for (const restore of undo.splice(0)) restore();
    };
    const scan = {
      invalidate() {},
      render() {
        reset();
        for (const section of document.children) {
          if (
            section instanceof Container &&
            section.children.some(
              (c) =>
                c instanceof CustomMessageComponent ||
                c instanceof ToolExecutionComponent ||
                Reflect.get(c, "entry")?.type === "custom",
            )
          ) {
            groupRows(section.children, selfFramed, tui, ui, undo);
          }
        }
        return [];
      },
    };
    document.children.unshift(scan);
    return {
      render: () => [],
      invalidate() {},
      dispose() {
        reset();
        document.removeChild(scan);
      },
    };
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
  scroll.scrollTo(scroll.scrollTop, { disableFollow: true });
  tui.renderNow();
  const y = Math.max(0, event.screenY - event.y);
  const shift = Math.min(y, Math.max(0, y + added + 2 - scroll.viewportHeight));
  scroll.scrollTo(scroll.scrollTop + shift);
}
