import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Editor } from "@earendil-works/pi-tui";

export default function replace(pi: ExtensionAPI) {
  pi.registerCommand("replace", {
    description: "Replace a Pi component during a session",
    async handler(part, ctx) {
      if (part === "wrapper") {
        const previous = ctx.ui.getEditorComponent()!;
        ctx.ui.setEditorComponent((...args) => previous(...args));
      } else if (part === "custom") ctx.ui.setEditorComponent((...args) => new CustomEditor(...args));
      else if (part === "plain") ctx.ui.setEditorComponent((tui, theme) => new Editor(tui, theme));
      else if (part === "editor") ctx.ui.setEditorComponent(undefined);
      else ctx.ui.setFooter(undefined);
      ctx.ui.notify(`Installed ${part}`, "info");
    },
  });
}
