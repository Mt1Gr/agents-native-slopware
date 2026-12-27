import { homedir } from "node:os";
import {
  type BashToolDetails,
  type CodemodeToolDetails,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ExtensionAPI,
  type ReadToolDetails,
  type Theme,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  getCapabilities,
  HStack,
  imageFallback,
  MouseRegion,
  stripTerminalSequences,
  Text,
  TruncatedText,
  type TUI,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { branchLines, quietBranch } from "../../tui/branch.ts";
import { line } from "../../tui/text.ts";
import { extensionPaths, extensionPreview } from "./extensions.ts";
import { groupAction, groupLabels, mcpName } from "./summary.ts";
import { anchor, mountTranscript, passiveOutput, type Row } from "./transcript.ts";

type Call = CodemodeToolDetails["calls"][number];
type Result = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];
type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

// Code Mode records tool names, but not task state or delivery outcomes.
const separate = new Set(["task", "task_status", "intercom", "contact_supervisor"]);
function groupable({ name }: Call) {
  return !separate.has(name) && /^[\w.-]+$/.test(name);
}

function toolLabel(name: string) {
  return name.replace(mcpName, "$1/$2");
}

export function eligible(result: Result) {
  const details = result.details as CodemodeToolDetails | undefined;
  if (!Array.isArray(details?.calls)) return;
  if (result.content.some((block) => block.type !== "text" && block.type !== "image")) return;
  // Pi puts image save failures in a text label, not in details.
  if (
    result.content.some((block) => block.type === "image") &&
    result.content.some((block) => block.type === "text" && /\[Image \([^\n]+\) could not be saved:/.test(block.text))
  )
    return;
  if (
    !details.calls.every(
      (c) =>
        (c?.status === "error" || (c?.status === "ok" && c.error === undefined)) &&
        c.cost === undefined &&
        typeof c.name === "string" &&
        c.name &&
        typeof c.args === "string",
    )
  )
    return;
  // Truncated model output can carry image notices that need Pi's full warning.
  if (
    details.fullOutputPath !== undefined &&
    (!details.calls.length || details.calls.some((c) => !groupable(c) || c.name.startsWith("models.")))
  )
    return;
  return details.calls;
}

const verbs = new Map([
  ["edit", "Edited"],
  ["write", "Wrote"],
  ["read", "Read"],
  ["bash", "Ran"],
]);

function target(call: Call) {
  // Pi's argument preview may end in the middle of a JSON string.
  let args: unknown;
  try {
    args = JSON.parse(call.args);
  } catch {
    return;
  }
  return safeTarget(call.name, args);
}

function safeTarget(name: string, args: unknown) {
  if (!args || typeof args !== "object") return;
  const { command, file_path, path } = args as Record<string, unknown>;
  const value = name === "bash" ? command : (path ?? file_path);
  if (typeof value !== "string" || value !== value.trim()) return;
  if (name !== "bash" && value.startsWith("@")) return;
  // Only ordinary spaces are unambiguous. The middle dot separates actions.
  if (/[·\p{Cc}\p{Cf}]|[^\S ]/u.test(value)) return;
  return value;
}

function actionLabels(calls: Call[], theme: Theme) {
  const title = (text: string) => theme.fg("toolTitle", text);
  if (!calls.length) return [title("1 script")];
  const counts = new Map<string, number>();
  for (const { name } of calls) counts.set(name, (counts.get(name) ?? 0) + 1);
  const parts: string[] = [];
  const compact: string[] = [];
  for (const [name, n] of counts) {
    const verb = verbs.get(name);
    const showTarget = calls.length === 1 || name === "edit" || name === "write";
    const single = n === 1 && verb && showTarget && calls.find((call) => call.name === name);
    const path = single && single.status === "ok" && target(single);
    const noun = name === "bash" ? "command" : toolLabel(name);
    const count = title(verb ? `${n} ${noun}${n === 1 ? "" : "s"}` : n === 1 ? noun : `${noun} × ${n}`);
    compact.push(count);
    if (path && verb) {
      const value = name === "bash" ? title(path) : theme.fg("accent", path.split("/").pop() || path);
      parts.push(title(theme.bold(verb)) + " " + value);
    } else parts.push(count);
  }
  const sep = theme.fg("dim", " · ");
  return [parts.join(sep), compact.join(sep), title(`${calls.length} action${calls.length === 1 ? "" : "s"}`)];
}

function actionCaption(calls: Call[], label: string) {
  return calls.length === 1 && calls[0].name === "bash" ? "1 command" : stripTerminalSequences(label);
}

function failure(first: Call | undefined, theme: Theme) {
  const title = (text: string) => theme.fg("error", theme.bold(text));
  if (!first) return [title("Script failed")];
  const tool =
    first.name === "bash"
      ? "Command"
      : verbs.has(first.name)
        ? first.name[0].toUpperCase() + first.name.slice(1)
        : first.name;
  const label = `${toolLabel(tool)} failed`;
  const value = verbs.has(first.name) && target(first);
  const lines = [title(label)];
  if (value) lines.unshift(title(label + ": ") + theme.fg("toolTitle", value));
  return lines;
}

function timeline(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const rows: { full: string; short: string }[] = [];
  const failedTargets = new Set<string>();
  let failed = 0,
    passed = 0;
  for (const call of calls) {
    const error = call.status === "error";
    if (rows.length === 8) {
      if (error) failed++;
      else passed++;
      continue;
    }
    const value = verbs.has(call.name) && target(call);
    const key = value && `${call.name}:${value}`;
    if (!error && (!key || !failedTargets.has(key))) {
      passed++;
      continue;
    }
    if (error && key) failedTargets.add(key);
    const mark = error ? theme.fg("error", "✗ ") : theme.fg("success", "✓ ");
    const short = "  " + mark + theme.fg("muted", toolLabel(call.name));
    rows.push({ short, full: value ? short + "  " + theme.fg("toolTitle", value) : short });
  }
  if (scriptFailed) rows.push({ full: theme.fg("error", "  ✗ Script failed"), short: theme.fg("error", "  ✗ script") });
  if (failed || passed) {
    const counts = [
      failed && `${failed} more failure${failed === 1 ? "" : "s"}`,
      passed && `${passed} other success${passed === 1 ? "" : "es"}`,
    ];
    const compact = [failed && `✗ ${failed}`, passed && `✓ ${passed}`];
    const color = failed ? "error" : "muted";
    rows.push({
      full: theme.fg(color, "  … " + counts.filter(Boolean).join(", ")),
      short: theme.fg(color, "  … " + compact.filter(Boolean).join("  ")),
    });
  }
  const title = theme.fg("toolTitle", theme.bold("codemode"));
  const time = scriptMs === undefined ? "" : ` ${(scriptMs / 1000).toFixed(1)}s`;
  return (width: number) => {
    const room = width - visibleWidth(title);
    const header = time && room >= time.length ? title + theme.fg("muted", time.padStart(room)) : title;
    return [
      truncateToWidth(header, width),
      ...rows.map(({ full, short }) => (visibleWidth(full) <= width ? full : truncateToWidth(short, width))),
    ];
  };
}

function summaryLine(lines: string[], mark: string) {
  return (width: number) => {
    const text = lines.find((line) => visibleWidth(mark + line) <= width) ?? lines.at(-1)!;
    return [truncateToWidth(mark + text, width)];
  };
}

function preview(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const failed = scriptFailed || calls.some((call) => call.status === "error");
  if (failed && calls.length + Number(scriptFailed) > 1) return timeline(calls, scriptFailed, theme, scriptMs);
  return failed
    ? summaryLine(failure(calls[0], theme), theme.fg("error", "✗ "))
    : summaryLine(actionLabels(calls, theme), theme.fg("muted", "▸ "));
}

function wrappedTitle(mark: string, text: string) {
  return (width: number) =>
    wrapTextWithAnsi(text, Math.max(1, width - 2)).map((line, i) => truncateToWidth((i ? "  " : mark) + line, width));
}

// Pi 1.10 keeps its fallback renderers private. Match their collapsed limits
// when a partial result or a notice needs to stay outside a preview.
function fallbackCall(name: string, args: unknown, theme: Theme, expanded: boolean) {
  const title = theme.fg("toolTitle", theme.bold(name));
  // Subagents supplies only a result renderer. Keep its compact argument header.
  if (name === "task" || name === "task_status") {
    return new Text(title + " " + theme.fg("muted", JSON.stringify(args)), 0, 0);
  }
  const entries = Object.entries(args ?? {});
  if (!entries.length) return new Text(title, 0, 0);
  if (expanded) {
    const lines = entries.map(([key, value]) => {
      const text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? String(value));
      return `  ${key}: ${stripTerminalSequences(text).replace(/\r/g, "").replace(/\n/g, "\n    ")}`;
    });
    return new Text(title + "\n" + theme.fg("muted", lines.join("\n")), 0, 0);
  }
  const pairs = entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(" ");
  return new Text(title + " " + theme.fg("muted", pairs.length > 100 ? pairs.slice(0, 97) + "..." : pairs), 0, 0);
}

const fallbackResult: NonNullable<ToolRenderers["renderResult"]> = (result, { expanded }, theme, ctx) => {
  const output = result.content
    .flatMap((block) => {
      if (block.type === "image")
        return ctx.showImages && getCapabilities().images ? [] : [imageFallback(block.mimeType)];
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip control characters from transcript text.
      return stripTerminalSequences(block.text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\ufff9-\ufffb]/g, "");
    })
    .join("\n");
  const lines = output.split("\n");
  const remaining = expanded ? 0 : lines.length - 10;
  if (remaining <= 0) return new Text(theme.fg("toolOutput", output), 0, 0);
  const hint = ctx.keyHint("app.tools.expand", "to expand");
  return new Text(
    theme.fg("toolOutput", lines.slice(0, 10).join("\n")) +
      theme.fg("muted", `\n... (${remaining} more lines, ${hint})`),
    0,
    0,
  );
};

function customLabel(name: string, args: unknown) {
  const argv = (args as { args?: unknown })?.args;
  const command = name === "browser" && Array.isArray(argv) && line(argv[0]);
  return command ? `${name} ${command}` : name;
}

function directPreview(name: string, result: Result, theme: Theme, ctx: Context, row: Row, custom: boolean) {
  const details = result.details as (ReadToolDetails & BashToolDetails) | undefined;
  if (
    details?.truncation?.truncated ||
    details?.imageUnsupportedByModel ||
    details?.fullOutputPath ||
    details?.fullOutputError ||
    result.content.some((block) => block.type !== "text" && !(name === "read" && block.type === "image"))
  )
    return;
  const mark = theme.fg("muted", "▸ ");
  if (name === "bash" || name === "powershell") {
    const last = result.content.at(-1);
    const error = ctx.isError && last?.type === "text" ? last.text : "";
    const exit = error.match(/Command exited with code (\d+)\s*$/);
    const timeout = error.match(
      /Command timed out after ([\d.]+) seconds(?:\. The shell exited .*until the timeout\.)?\s*$/,
    );
    if (ctx.isError && !exit && !timeout) return;
    const status = timeout
      ? theme.fg("error", `✗ timeout ${timeout[1]}s`)
      : exit
        ? theme.fg("error", `✗ exit ${exit[1]}`)
        : "";
    // Pi throws on timeout, so only the footer before the status survives, not details.
    const footer =
      timeout &&
      error
        .slice(0, timeout.index)
        .match(/\[Showing (?:lines|last) [^\n]+\. (Full output|Could not save the full output): [^\n]+\]\n\n$/);
    if (footer) {
      row.standalone = true;
      const notice =
        footer[1] === "Full output" ? theme.fg("muted", "output saved") : theme.fg("error", "output save failed");
      return wrappedTitle(mark, status + theme.fg("dim", " · ") + notice);
    }
    if (ctx.isError) {
      row.failure = status;
      return wrappedTitle(mark, status + theme.fg("dim", " · ") + theme.fg("muted", "1 command"));
    }
    const { command } = ctx.args as { command: string };
    const first = safeTarget("bash", { command: command.split("\n", 1)[0] });
    const label = first ? `${name === "bash" ? "$" : "PS>"} ${first}${first === command ? "" : " …"}` : "1 command";
    return wrappedTitle(mark, theme.fg("toolTitle", theme.bold(label)));
  }
  if (custom || mcpName.test(name)) {
    const status = ctx.isError ? theme.fg("error", "✗ ") : "";
    if (ctx.isError) row.failure = theme.fg("error", `✗ ${toolLabel(name)} failed`);
    return wrappedTitle(mark, status + theme.fg("toolTitle", custom ? customLabel(name, ctx.args) : toolLabel(name)));
  }
  if (ctx.isError) return;
  if (name === "grep" || name === "find" || name === "ls") {
    // These tools only attach details when the output carries a limit warning.
    if (details && Object.keys(details).length) return;
    const { pattern, path } = ctx.args as Record<string, unknown>;
    const label = name === "ls" ? `ls ${line(path) || "."}` : `${name} ${line(pattern)} in ${line(path) || "."}`;
    return wrappedTitle(mark, theme.fg("toolTitle", label));
  }
  if (name === "read") {
    // Pi already knows how to label resources, skills, docs and line ranges.
    const header = new HStack([
      { component: new Text(mark, 0, 0), basis: 2, shrink: 0 },
      { component: ctx.state.toolPreviewCall, basis: 0, grow: 1 },
    ]);
    return (width: number) => header.render(width);
  }
  const value = safeTarget(name, ctx.args);
  const path = value?.startsWith(homedir() + "/") ? "~" + value.slice(homedir().length) : value;
  const count = theme.fg("muted", `1 ${name}`);
  return wrappedTitle(mark, path ? theme.fg("toolTitle", theme.bold(name)) + " " + theme.fg("accent", path) : count);
}

function pending(name: string, ctx: Context, theme: Theme, calls: Call[] = []) {
  if (extensionPaths.has(name)) {
    const args = ctx.args as Record<string, unknown>;
    const action =
      name === "task_status" && ["wait-any", "wait-all"].includes(line(args?.action))
        ? "Waiting for tasks"
        : [name, line(args?.action ?? args?.name)].filter(Boolean).join(" ");
    return new TruncatedText(theme.fg("muted", `▸ ${action}…`), ctx.outputPad);
  }
  const failed = calls.find((c) => c.status === "error");
  const active = calls.find((c) => c.status === "running");
  const tool = active?.name ?? name;
  const value = active ? target(active) : ctx.executionStarted && safeTarget(name, ctx.args);
  const verb = tool === "bash" ? "Running" : tool === "edit" ? "Editing" : tool === "write" ? "Writing" : "Reading";
  const text = value && verbs.has(tool) ? `${verb} ${value}` : "Working…";
  const label = failed
    ? theme.fg("error", `✗ ${failed.name} failed`) + (active ? ` · ${text}` : "")
    : theme.fg("muted", `▸ ${text}`);
  return new TruncatedText(label, ctx.outputPad);
}

function groupView(row: Row, view: Component, theme: Theme, pad: number, tui: TUI | undefined): Component {
  // Pi inserts a blank line before each nonempty tool. Let the first row own
  // the list, while each tool still renders its own expanded output.
  const list = new Container();
  return {
    invalidate() {
      view.invalidate();
    },
    handleMouse(event) {
      return row.group ? list.handleMouse(event) : view.handleMouse?.(event);
    },
    render(width) {
      const members = row.group;
      if (!members) return view.render(width);
      if (members[0] !== row) return [];
      list.clear();
      const saved = members.some((r) => r.saved) ? theme.fg("muted", " · output saved") : "";
      const labels = groupLabels(members, theme);
      const room = width - 2 * pad - 2;
      const label = labels.find((text) => visibleWidth(text + saved) <= room) ?? labels.at(-1)!;
      const header = branchLines(label + saved, theme, pad, width, row.open);
      const titleWidth = Math.max(1, room);
      list.addChild(
        new MouseRegion({ render: () => header, invalidate() {} }, (event) => {
          if (event.type !== "click" || event.button !== "left") return;
          const open = !row.open;
          for (const member of members) {
            member.open = open;
            if (!open && member.detail) member.host?.setExpanded(false);
          }
          if (open) {
            const rows = members.reduce((n, member) => n + member.label!(titleWidth).length, header.length - 1);
            anchor(tui, event, rows);
            // Publish the shifted mouse targets before another click can reach the list.
            tui?.renderNow();
          }
          return { handled: true };
        }),
      );
      if (row.open)
        for (const member of members) {
          const item = new Container();
          if (!member.detail?.includesTitle) {
            const title = member.label!(titleWidth);
            const guide = " ".repeat(pad + 2);
            item.addChild({
              invalidate() {},
              render: () =>
                title.map((line, i) =>
                  truncateToWidth(guide + (member.detail && !i ? line.replace("▸", "▾") : line), width),
                ),
            });
          }
          if (member.detail) item.addChild(member.detail.view);
          list.addChild(
            new MouseRegion(item, (event) => {
              if (event.type !== "click" || event.button !== "left") return;
              member.host?.setExpanded(!member.detail);
              if (member.detail) anchor(tui, event, member.detail.view.render(width).length);
              return { handled: true };
            }),
          );
        }
      return list.render(width);
    },
  };
}

export default function uiTranscript(pi: ExtensionAPI) {
  const restored = new WeakSet<object>();
  const selfFramed = new Set<string>();
  let toolsExpanded = () => false;
  let tui: TUI | undefined;
  pi.on("session_start", (_, { ui, sessionManager }) => {
    toolsExpanded = () => ui.getToolsExpanded();
    tui = mountTranscript(ui, selfFramed);
    for (const entry of sessionManager.getBranch()) {
      if (entry.type !== "message" || entry.message.role !== "assistant") continue;
      for (const block of entry.message.content) {
        if (block.type === "toolCall" && block.arguments && typeof block.arguments === "object")
          restored.add(block.arguments);
      }
    }
  });
  const cwd = process.cwd();
  const files = [
    createReadToolDefinition(cwd),
    createWriteToolDefinition(cwd),
    createEditToolDefinition(cwd),
    createFindToolDefinition(cwd),
    createGrepToolDefinition(cwd),
    createLsToolDefinition(cwd),
  ];
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (!base) return base;
    const native = files.find((tool) => tool.name === name);
    if (native && (base.renderCall !== native.renderCall || base.renderResult !== native.renderResult)) return base;
    const owner = extensionPaths.get(name);
    const shell = name === "bash" || name === "powershell";
    const mcp = mcpName.test(name);
    const custom = !native && !owner && !shell && !mcp && name !== "codemode";
    if (!native && name !== "codemode") {
      const source = pi.getAllTools().find((tool) => tool.name === name)?.sourceInfo;
      if (custom && (!source || source.source === "builtin")) return base;
      // Pi supplies MCP renderers for replay even before the server connects.
      if (mcp && source && source.path !== "builtin:mcp") return base;
      if (owner && source?.path !== owner) return base;
      if (shell && source?.source !== "builtin") return base;
    }
    if (base.renderShell === "self" && name !== "edit") {
      if (custom) selfFramed.add(name);
      return base;
    }
    if (!custom && (!base.renderResult || (!base.renderCall && name !== "task" && name !== "task_status"))) return base;
    const renderCall = base.renderCall ?? ((args, theme, ctx) => fallbackCall(name, args, theme, ctx.expanded));
    const renderResult = base.renderResult ?? fallbackResult;
    return {
      renderShell: "self",
      renderCall(args, theme, ctx) {
        const { state } = ctx;
        // Native headers prefer the legacy alias, but execution uses path.
        if (native && args && typeof args === "object" && "file_path" in args && "path" in args) {
          args = { ...args, file_path: args.path };
        }
        // Pi starts terminal rows before execution. Export starts with an
        // already-running call and renders each slot separately, without a box.
        if (!state.toolPreviewRow && ctx.executionStarted && ctx.isPartial) return renderCall(args, theme, ctx);
        // Pi recovers each slot independently. If the call throws, its old
        // view is detached and the result must render in Pi's own slot.
        state.toolPreviewRow ??= {};
        const row: Row = state.toolPreviewRow;
        state.toolPreviewView = undefined;
        // Ask Pi for the plain path and range instead of a second disclosure hint.
        const skill = name === "read" && /(?:^|[/\\])SKILL\.md$/.test(safeTarget(name, args) ?? "");
        const call = renderCall(args, theme, {
          ...ctx,
          expanded: ctx.expanded || skill,
          lastComponent: state.toolPreviewCall,
        });
        const globalExpanded = toolsExpanded();
        if (row.globalExpanded !== globalExpanded) row.open = false;
        row.globalExpanded = globalExpanded;
        state.toolPreviewCall = call;
        if (ctx.isPartial && !ctx.expanded && !(custom && ctx.executionStarted)) {
          const view = ctx.lastComponent instanceof Container ? ctx.lastComponent : new Container();
          view.clear();
          // Pi leaves a restored call partial when no result was saved.
          view.addChild(
            !ctx.executionStarted && ctx.args && typeof ctx.args === "object" && restored.has(ctx.args)
              ? new TruncatedText(theme.fg("muted", "▸ No result recorded"), ctx.outputPad)
              : custom
                ? new TruncatedText(theme.fg("muted", `▸ ${customLabel(name, args)}…`), ctx.outputPad)
                : pending(name, ctx, theme),
          );
          state.toolPreviewView = view;
          return view;
        }
        const bg = ctx.isPartial ? "toolPendingBg" : ctx.isError ? "toolErrorBg" : "toolSuccessBg";
        const view =
          base.renderShell === "self" ? new Container() : new Box(ctx.outputPad, 1, (text) => theme.bg(bg, text));
        view.addChild(call);
        state.toolPreviewView = view;
        return groupView(row, view, theme, ctx.outputPad, tui);
      },
      renderResult(result, options, theme, ctx) {
        const { state } = ctx;
        const row: Row = state.toolPreviewRow;
        if (!state.toolPreviewView) return renderResult(result, options, theme, ctx);
        const expanded = ctx.expanded;
        // Pi needs the final result to stop its progress timer even when we show a summary.
        const detail = renderResult(result, options, theme, { ...ctx, lastComponent: state.toolPreviewResult });
        state.toolPreviewResult = detail;
        const view: Box | Container = state.toolPreviewView;
        if (ctx.isPartial && !expanded && !custom) {
          if (name === "codemode") {
            view.clear();
            view.addChild(pending(name, ctx, theme, (result.details as CodemodeToolDetails | undefined)?.calls));
          }
          return ctx.lastComponent instanceof Container ? ctx.lastComponent : new Container();
        }
        if (expanded && row.open) {
          // Ctrl+T can split a group without rebuilding the standalone view.
          view.addChild(detail);
          if (name === "read") {
            // Pi's expanded read header already includes the range and wraps long paths.
            const read = new Container();
            read.addChild(state.toolPreviewCall);
            read.addChild(detail);
            const pad = " ".repeat(ctx.outputPad);
            row.detail = {
              includesTitle: true,
              view: {
                invalidate: () => read.invalidate(),
                render: (width) =>
                  read
                    .render(Math.max(1, width - 2 * pad.length - 4))
                    .map((line, i) => truncateToWidth(pad + theme.fg("dim", i ? "    " : "  ▾ ") + line, width)),
              },
            };
          } else {
            row.detail = { view, includesTitle: false };
          }
          return new Container();
        }
        row.detail = undefined;
        row.actions = undefined;
        row.failure = undefined;
        row.tasks = undefined;
        row.standalone = false;
        row.wait = undefined;
        row.saved = undefined;
        const images = result.content.filter((block) => block.type === "image").length;
        let render: Component["render"] | undefined;
        let caption: string | undefined;
        if (!ctx.isPartial && name === "codemode") {
          const calls = expanded ? undefined : eligible(result);
          if (calls) {
            render = preview(calls, ctx.isError, theme, ctx.durationMs);
            row.saved = (result.details as CodemodeToolDetails).fullOutputPath;
          }
          const success = calls && !ctx.isError && calls.every((c) => c.status === "ok");
          // Pi only reports a failed spill in the truncated output block.
          const output = result.content[1];
          if (
            render &&
            !row.saved &&
            output?.type === "text" &&
            output.text.startsWith("Warning: truncated output (original token count: ") &&
            /\n\n\[Could not save the full output: .+\]$/.test(output.text)
          ) {
            row.standalone = true;
            const script = render;
            const warning = theme.fg("warning", "⚠ output save failed");
            render = (width) => {
              const lines = script(width);
              const combined = lines[0] + " · " + warning;
              if (lines.length === 1 && visibleWidth(combined) <= width) return [combined];
              return [...lines, ...wrapTextWithAnsi(warning, width)];
            };
          } else if (calls && render && !images && calls.every(groupable)) {
            row.actions = calls
              .filter((c) => c.status === "ok")
              .map((c) =>
                groupAction(
                  c.name,
                  ctx.cwd,
                  c.name === "edit" || c.name === "write" || c.name === "read" ? target(c) : undefined,
                ),
              );
            const mark = theme.fg("muted", "▸ ");
            if (!success) {
              const errors = calls.filter((c) => c.status === "error");
              const count = errors.length + Number(ctx.isError);
              row.failure =
                count > 1
                  ? theme.fg("error", `✗ ${count} failures`)
                  : theme.fg("error", "✗ ") + failure(errors[0], theme).at(-1)!;
              const script = render;
              row.label = (width) => {
                const lines = script(Math.max(1, width - 2));
                return [mark + lines[0], ...lines.slice(1)];
              };
            } else {
              if (!calls.length) row.actions.push({ name: "script" });
              const prefix = theme.fg("toolTitle", theme.bold("codemode")) + theme.fg("dim", " · ");
              const suffix = row.saved ? theme.fg("muted", " · output saved") : "";
              const labels = actionLabels(calls, theme);
              caption = theme.fg("muted", actionCaption(calls, labels[0]));
              row.label = wrappedTitle(mark, prefix + labels[0] + suffix);
            }
          } else if (calls && (images || (!ctx.isError && (success || calls.length === 1)))) {
            row.standalone = true;
            if (success) {
              const count = images ? ` · ${images} image${images === 1 ? "" : "s"}` : "";
              caption = theme.fg("muted", actionCaption(calls, actionLabels(calls, theme)[0]) + count);
            }
          }
        } else if (owner && !ctx.isPartial && !expanded && result.content.every((c) => c.type === "text")) {
          const output = result.content[0];
          const info = extensionPreview(
            name,
            ctx.args as Record<string, unknown>,
            result.details,
            ctx.isError,
            output?.type === "text" ? output.text : undefined,
          );
          if (info) {
            const mark = info.caution
              ? theme.fg("warning", "⚠ ")
              : info.warning
                ? theme.fg("error", "✗ ")
                : theme.fg("muted", "▸ ");
            const label = summaryLine(
              [info.text, ...(info.shorter ?? [])].map((text) => theme.fg("toolTitle", line(text))),
              mark,
            );
            render = label;
            row.wait = info.wait;
            row.tasks = info.tasks;
            if (!info.warning && !info.caution) {
              row.standalone = true;
              caption = theme.fg("muted", line(info.text));
              if (name === "web_search" || name === "web_fetch") row.actions = [{ name }];
            } else if (name === "intercom") {
              row.standalone = true;
              caption = mark + theme.fg("toolTitle", line(info.text));
            }
            row.label = wrappedTitle(theme.fg("muted", "▸ "), theme.fg("toolTitle", line(info.text)));
          }
        } else if (!ctx.isPartial && !owner && !expanded) {
          const passive =
            !custom ||
            passiveOutput(
              theme,
              [state.toolPreviewCall, detail],
              result.details,
              [name, ...result.content.map((c) => (c.type === "text" ? c.text : undefined))],
              ctx.isError,
            );
          const direct = passive ? directPreview(name, result, theme, ctx, row, custom) : undefined;
          render = direct;
          if (direct) {
            // Keep graphics at their own host so Pi can display them in place on expansion.
            if (images) row.standalone = true;
            if (!row.standalone && !row.failure) row.actions = [groupAction(name, ctx.cwd, safeTarget(name, ctx.args))];
            if ((shell && !ctx.isError) || name === "edit" || name === "write") caption = groupLabels([row], theme)[0];
            row.label = direct;
          }
        }
        if (!render) {
          view.addChild(detail);
          return new Container();
        }
        view.clear();
        const summary: Component = {
          invalidate() {},
          handleMouse(event) {
            if (!row.branch || row.group || !row.host || event.type !== "click" || event.button !== "left") return;
            row.host.setExpanded(true);
            anchor(tui, event, row.host.render(event.width + 2 * ctx.outputPad).length);
            return { handled: true };
          },
          render(width) {
            if (row.group) return [];
            if (row.branch) {
              if (caption) {
                const saved = row.saved ? theme.fg("muted", " · output saved") : "";
                return branchLines(caption + saved, theme, 0, width);
              }
              const lines = [...render(width)];
              if (row.saved) lines.push(truncateToWidth(theme.fg("muted", "  output saved"), width));
              return lines.map((line) => quietBranch(theme, line));
            }
            const lines = [...render(width)];
            if (row.saved)
              lines.push(...wrapTextWithAnsi(theme.fg("muted", `Full output: ${row.saved}`), Math.max(1, width)));
            return lines;
          },
        };
        if (!ctx.outputPad) return summary;
        const box = new Box(ctx.outputPad, 0);
        box.addChild(summary);
        return box;
      },
    };
  });
}
