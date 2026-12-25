import { defineFacet } from "@earendil-works/pi-roam/v1";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { picker } from "./plugin.ts";

export default defineFacet((_host, self) => {
  composerPart(self, {
    slot: "suggestions",
    part: picker.id("skills"),
    trigger: { character: "$" },
    completes: { kind: "mentions", types: ["pi.prompt.skill" as MentionTypeName] },
  });
});
