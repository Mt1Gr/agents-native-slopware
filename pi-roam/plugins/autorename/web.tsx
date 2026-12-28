import { defineFacet, Translations, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import {
  command,
  EditIcon,
  useAction,
  useCommand,
  useHeld,
  useHost,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CommandMenu } from "@earendil-works/pi-roam/v1/web/kit";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { rename, Titles } from "./plugin.ts";

const messages = rename.messages({ en: { title: "Auto-rename session", alias: "/auto-rename" } });
const autoRename = {
  id: rename.id("rename"),
  title: messages.message("title"),
  searchTerms: [messages.message("alias")],
  icon: EditIcon,
};
const none = [] as const;

function Handler({ where: { session, conversation } }: ComposerButtonProps) {
  const host = useHost();
  const menu = useRegistry(CommandMenu);
  const place = useWorkspace(session, none);
  const titles = useHeld(Titles, session ? { session } : undefined, none);
  const send = titles.kind === "ready" ? titles.held.can.send : undefined;
  const action = useAction(send);
  useCommand(
    autoRename,
    session && conversation && send && place.kind === "ready" && place.held.can.rename && !action.pending
      ? async () => {
          const result = await action.run(async (ctx) => {
            const ref = await host.get(Workspace, { workspace: session }, ctx);
            try {
              const previous = ref.info.value.name;
              const name = await send.generate({ conversation }, ctx);
              if (ref.info.value.name !== previous) throw Error("The session was renamed while generating a title.");
              const write = withTicks(ref, "rename");
              if (!write) throw Error("You need Rename permission.");
              await write.setName({ name }, ctx);
              if (ref.info.value.name !== name) throw Error("The new session name was not saved.");
            } finally {
              ref.release();
            }
          });
          if (result.kind === "failed") menu?.failed(autoRename.id, result.error);
        }
      : undefined,
  );
  return null;
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  command(self, autoRename);
  composerPart(self, { slot: "below", part: rename.id("handler"), component: Handler });
});
