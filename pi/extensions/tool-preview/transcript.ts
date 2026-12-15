import { AssistantMessageComponent, ToolExecutionComponent, type CodemodeToolDetails, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Container, ScrollView, type Component, type TUI } from "@earendil-works/pi-tui";

export type Action = Pick<CodemodeToolDetails["calls"][number], "name" | "args" | "status">;
export type Row = {
  actions?: Action[];
  wait?: { key: string; labels: string[] };
  failures: number;
  saved?: string;
  label?: (width: number) => string;
  detail?: Component;
  group?: Row[];
  open?: boolean;
  globalExpanded?: boolean;
  host?: ToolExecutionComponent;
};

// Pi 1.10 doesn't expose transcript order or the host of a renderer. Only
// group recognized rows: a notice, compaction or unknown renderer ends a run.
function rowFor(child: Component): Row | undefined {
  if (!(child instanceof ToolExecutionComponent) || typeof child.setExpanded !== "function") return;
  return Reflect.get(child, "rendererState")?.toolPreviewRow;
}

function groupRows(children: Component[]) {
  let run: Row[] = [];
  function finish() {
    if (run.length > 1) {
      const open = run.some(row => row.open);
      for (const row of run) {
        row.group = run;
        row.open = open;
      }
    }
    run = [];
  }
  for (const child of children) {
    if (child instanceof AssistantMessageComponent) {
      if (Reflect.get(child, "hasToolCalls") && Reflect.get(child, "hiddenThinkingLabel") === "Thinking..." &&
          typeof child.setHiddenThinkingLabel === "function") {
        child.setHiddenThinkingLabel("");
      }
      if (child.children.every(c => c instanceof Container && !c.children.length)) continue;
    }
    const row = rowFor(child);
    if (row && child instanceof ToolExecutionComponent) {
      row.host = child;
      row.group = undefined;
      if (row.actions?.length || row.wait) {
        if (run[0]?.wait?.key !== row.wait?.key) finish();
        run.push(row);
        continue;
      }
    }
    finish();
  }
  finish();
}

export function mountTranscript(ui: ExtensionUIContext) {
  let terminal: TUI | undefined;
  ui.setWidget("tool-preview", tui => {
    terminal = tui;
    return new Container();
  });
  let scanned = false;
  return function refresh() {
    const document = terminal?.children[0];
    if (!(document instanceof Container) || scanned) return terminal;
    // All rows render synchronously. Scan once even for a long transcript.
    scanned = true;
    queueMicrotask(() => { scanned = false; });
    for (const section of document.children) {
      if (section instanceof Container && section.children.some(rowFor)) groupRows(section.children);
    }
    return terminal;
  };
}

export function anchor(tui: TUI | undefined, y: number, added: number) {
  if (tui?.mode !== "fullscreen") return;
  const primary = Reflect.get(tui, "getPrimaryScrollView");
  if (typeof primary !== "function") return;
  const scroll = primary.call(tui);
  if (!(scroll instanceof ScrollView)) return;
  // Freeze follow-end before layout grows. Keep the disclosure visible even
  // when the output alone is taller than the viewport.
  scroll.scrollTo(scroll.scrollTop, {disableFollow:true});
  tui.renderNow();
  const shift = Math.min(y, Math.max(0, y + added + 2 - scroll.viewportHeight));
  scroll.scrollTo(scroll.scrollTop + shift);
}
