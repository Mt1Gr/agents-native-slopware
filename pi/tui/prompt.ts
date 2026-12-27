import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent";

export type Contribution<T> = { value: T; editor?: ReturnType<ExtensionUIContext["getEditorComponent"]> };

// Pi can replace the editor without disposing the footer or the feature widgets.
export function contribute<T>(pi: ExtensionAPI, ui: ExtensionUIContext, channel: string, value: T) {
  const part: Contribution<T> = { value };
  const publish = () => pi.events.emit(channel, part);
  const unsubscribe = pi.events.on("slopware:prompt-ready", publish);
  publish();
  return {
    inline: () => !!part.editor && part.editor === ui.getEditorComponent(),
    dispose() {
      unsubscribe();
      pi.events.emit(channel, undefined);
    },
  };
}
