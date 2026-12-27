import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Omarchy installs both components on session_start. Its first footer row is already stats.
export default function omarchy(pi: ExtensionAPI) {
  pi.on("session_start", (_, ctx) => {
    class PlaceEditor extends CustomEditor {
      renderTopBorder() {
        return ctx.sessionManager.getCwd();
      }
    }
    ctx.ui.setEditorComponent((tui, theme, keys) => new PlaceEditor(tui, theme, keys));
    ctx.ui.setFooter(() => ({ invalidate() {}, render: () => ["42 tok/s", "extension status"] }));
  });
}
