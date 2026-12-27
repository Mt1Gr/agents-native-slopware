import type { CustomEditor, ExtensionContext } from "@earendil-works/pi-coding-agent";

// Pi populates editor history on startup, but /reload only rebuilds the transcript.
export function restorePromptHistory(editor: CustomEditor, ctx: ExtensionContext) {
  for (const entry of ctx.sessionManager.buildContextEntries()) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const content = entry.message.content ?? [];
    editor.addToHistory(
      typeof content === "string"
        ? content
        : content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join(""),
    );
  }
}
