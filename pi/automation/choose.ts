import { getSelectListTheme, keyText, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, SelectList, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { panelOverlay } from "./panel.ts";

// The native dialog wraps its title but cannot scroll it. Keep actions visible even for a full prompt or unit file.
export function choose(ctx: ExtensionContext, text: string, actions: string[], signal?: AbortSignal) {
  if (signal?.aborted) return Promise.resolve(undefined);
  const width = Math.max(1, process.stdout.columns - 2);
  if (wrapTextWithAnsi(text, width).length + actions.length + 11 <= process.stdout.rows) {
    return ctx.ui.select(text, actions, { signal });
  }
  return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
    const list = new SelectList(
      actions.map((value) => ({ value, label: value })),
      actions.length,
      getSelectListTheme(),
    );
    const cancel = () => done(undefined);
    list.onSelect = (item) => done(item.value);
    list.onCancel = cancel;
    signal?.addEventListener("abort", cancel, { once: true });
    let offset = 0,
      page = 1;
    return {
      dispose() {
        signal?.removeEventListener("abort", cancel);
      },
      invalidate() {
        list.invalidate();
      },
      handleInput(data) {
        if (isKeyRelease(data)) return;
        if (keys.matches(data, "tui.select.pageUp")) offset -= page;
        else if (keys.matches(data, "tui.select.pageDown")) offset += page;
        else list.handleInput(data);
        tui.requestRender();
      },
      render(columns) {
        const body = wrapTextWithAnsi(text, Math.max(1, columns - 2));
        const options = list.render(columns);
        page = Math.max(1, tui.terminal.rows - options.length - 5);
        offset = Math.max(0, Math.min(offset, body.length - page));
        const scroll =
          body.length > page
            ? `${keyText("tui.select.pageUp")}/${keyText("tui.select.pageDown")} ${offset + 1}–${offset + page}/${body.length} · `
            : "";
        const hint = `${scroll}${keyText("tui.select.confirm")} select · ${keyText("tui.select.cancel").split("/")[0]} back`;
        const border = theme.fg("borderAccent", "─".repeat(columns));
        return [
          border,
          ...body.slice(offset, offset + page).map((s) => ` ${s}`),
          "",
          ...options,
          "",
          theme.fg("muted", truncateToWidth(` ${hint}`, columns)),
          border,
        ];
      },
    };
  }, panelOverlay);
}
