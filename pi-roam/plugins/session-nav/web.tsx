import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useRef } from "react";
import { nav } from "./plugin.ts";
import { neighbour } from "./rail.ts";

const messages = nav.messages({ en: { previous: "Previous sidebar session", next: "Next sidebar session" } });
const previous: Command = { id: nav.id("previous"), title: messages.message("previous") };
const next: Command = { id: nav.id("next"), title: messages.message("next") };

function SessionCommands() {
  const anchor = useRef<HTMLSpanElement>(null);
  function step(direction: -1 | 1) {
    const rail = anchor.current?.closest("[data-coding-rail]");
    const link = rail && neighbour(rail, direction);
    if (!link) return;
    link.scrollIntoView({ block: "nearest" });
    link.click();
  }
  useCommand(previous, () => step(-1));
  useCommand(next, () => step(1));
  return <span hidden ref={anchor} />;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  command(self, previous);
  command(self, next);
  self.contribute(CodingRailSections, [
    { slot: "header", part: nav.id("commands"), order: 60, component: SessionCommands },
  ]);
});
