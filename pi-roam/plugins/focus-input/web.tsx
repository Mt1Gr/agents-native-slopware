import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { commandsAt, type Handler, useCommandsVersion } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect, useState } from "react";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { input } from "./plugin.ts";

const messages = input.messages({ en: { focus: "Focus message input" } });
const focusInput: Command = { id: input.id("focus"), title: messages.message("focus") };

function FocusCommand({ where, focus }: ComposerButtonProps) {
  // Let the closing command menu finish restoring its previous focus first.
  useCommand(
    focusInput,
    where.conversation === undefined
      ? undefined
      : () => {
          requestAnimationFrame(focus);
        },
  );
  return null;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  command(self, focusInput);
  self.contribute(CodingRailSections, [{ slot: "header", part: input.id("rail"), order: 61, component: RailCommand }]);
  // Unlike controls, below stays mounted even when buttons overflow into More.
  composerPart(self, { slot: "below", part: input.id("handler"), component: FocusCommand });
});

// A focused sidebar link starts outside the pane. Ask Roam what the same
// command would do with nothing focused, never forwarding back to the rail.
function RailCommand() {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const [forward, setForward] = useState<Handler>();
  useCommandsVersion();
  useLayoutEffect(() => {
    if (!anchor) return;
    const local = commandsAt(anchor).find((item) => item.command === focusInput.id);
    // An overlay masks even our mounted rail handler. Keep it registered so
    // the command menu can still list it beneath its own modal scope.
    if (forward && !local) return;
    const target = commandsAt(null).find((item) => item.command === focusInput.id);
    const next = target?.scope === local?.scope ? undefined : target?.handler;
    if (next !== forward) setForward(next);
  });
  useCommand(focusInput, forward && (() => forward.run(undefined)));
  return <span hidden ref={setAnchor} />;
}
