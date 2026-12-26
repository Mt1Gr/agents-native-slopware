import { Autocomplete } from "@base-ui/react/autocomplete";
import { Composer, type ComposerSuggestionMatch, SearchDialog, Text } from "@earendil-works/elanor-react";
import {
  defineFacet,
  PI_WORKSPACE,
  RolePlaces,
  type RolePlaceRow,
  Translations,
} from "@earendil-works/pi-roam/v1";
import { SessionMention, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ChatBubbleIcon,
  Popover,
  type Popup,
  usePopup,
  useErrorText,
  useHeld,
  useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CommandGroup, CommandResultContent } from "@earendil-works/pi-roam/v1/web/commands";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cutoff, groupsFor } from "./groups.ts";
import { picker } from "./plugin.ts";

const messages = picker.messages({
  en: {
    search: "Search sessions and projects",
    global: "Without a project",
    working: (name: string) => `${name}, working`,
    group: (name: string) => `${name}`,
    loading: "Searching…",
    empty: "No matching sessions",
    recent: "No recent sessions. Search all sessions above.",
  },
});
const trigger = [{ character: "@@" }, { character: "@" }];
type Target = { anchor: Range; range: ComposerSuggestionMatch["range"] };
const places = {
  under: PI_WORKSPACE,
  kind: SessionWorkspace.name,
  containers: false,
  makes: "",
  activity: true,
};
const list = ["list"] as const;

// The stock list groups by mention type, not project. Use a focused search popover
// rather than mounting a second suggestions list on the same composer.
function Picker({ where }: ComposerButtonProps) {
  const match = Composer.useSuggestionMatch(trigger);
  const popup = usePopup();
  const [target, setTarget] = useState<Target>();
  const previous = useRef(match);
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = match;
    if (popup.open) return;
    if (target) setTarget(undefined);
    // Only a second @ typed here opens the picker. Refocusing an existing
    // draft, moving the caret or undoing an insertion must not reopen it.
    if (
      match?.character !== "@@" ||
      match.query ||
      last?.character !== "@" ||
      last.query ||
      last.range.start !== match.range.start
    )
      return;
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return;
    setTarget({ anchor: selection.getRangeAt(0).cloneRange(), range: match.range });
    popup.onOpenChange(true);
  }, [match, popup, target]);
  return popup.open && target ? <Sessions where={where} popup={popup} {...target} /> : null;
}

// A session pick is an action, not a navigation. Use a button like Roam's command results.
function renderButton({ href: _href, ...props }: { href?: string; children?: ReactNode }) {
  return <button type="button" {...props} />;
}

function Sessions({
  where,
  anchor,
  popup,
  range,
}: Pick<ComposerButtonProps, "where"> & Target & { popup: Popup }) {
  const { t } = useMessages(messages);
  const actions = Composer.useActions<MentionChip>();
  const [draft] = useState(() => actions.getValue());
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const held = useHeld(RolePlaces, places, list);
  const rows = held.kind === "ready" ? held.held.data.list.rows : undefined;
  const errorText = useErrorText();
  const groups = useMemo(() => groupsFor(rows ?? [], where, query, cutoff(new Date())), [rows, where, query]);
  const label = t("search");
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const tab = event.key === "Tab" && !event.shiftKey;
    const dismiss = event.key === "Escape" || (tab && !groups.length && held.kind === "ready");
    if (dismiss || (event.key === "Backspace" && !query)) {
      event.preventDefault();
      event.stopPropagation();
      if (actions.getValue() === draft) actions.insert(dismiss ? "" : "@", { at: range });
      popup.onOpenChange(false);
      actions.focus({ at: "caret" });
    } else if (tab) {
      const id = event.currentTarget.getAttribute("aria-activedescendant");
      const option = id ? event.currentTarget.ownerDocument.getElementById(id) : null;
      if (option?.matches("[role=option]:not([aria-disabled=true]):not(:disabled)")) {
        event.preventDefault();
        option.click();
      }
    }
  }

  function pick(row: RolePlaceRow) {
    if (actions.getValue() !== draft) {
      popup.onOpenChange(false);
      return;
    }
    actions.insert(
      {
        kind: "mention",
        id: crypto.randomUUID(),
        label: row.name,
        type: SessionMention.name,
        subject: { session: row.workspace },
      },
      { at: range, space: true },
    );
    popup.onOpenChange(false);
    actions.focus({ at: "caret" });
  }
  return (
    <Popover.Root popup={popup}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="top"
          align="start"
          sideOffset={6}
          collisionAvoidance={{ fallbackAxisSide: "none" }}
        >
          <Popover.Popup
            aria-label={label}
            initialFocus={input}
            finalFocus={false}
            style={{ width: "min(20rem, var(--available-width))" }}
          >
            <Autocomplete.Root
              inline
              open
              mode="none"
              autoHighlight="always"
              keepHighlight
              value={query}
              onValueChange={setQuery}
            >
              <SearchDialog.Input
                aria-label={label}
                {...(!groups.length && { "aria-activedescendant": undefined })}
                placeholder={label}
                ref={input}
                onKeyDownCapture={onKeyDown}
              />
              <SearchDialog.List
                aria-label={label}
                style={{
                  maxHeight: "min(18rem, 42dvh, calc(var(--available-height) - 3rem))",
                  overflowY: "auto",
                  padding: 0,
                }}
              >
                {groups.map((group) => (
                  <CommandGroup
                    key={group.id}
                    title={group.name ? messages.message("group", group.name) : messages.message("global")}
                  >
                    {group.entries.map(({ row, working }) => (
                      <SearchDialog.Result
                        key={row.workspace}
                        value={row.workspace}
                        nativeButton
                        render={renderButton}
                        aria-label={working ? t("working", row.name) : row.name}
                        style={({ highlighted }) => ({
                          background: highlighted ? undefined : "none",
                          border: 0,
                          width: "100%",
                          textAlign: "start",
                          cursor: "pointer",
                          paddingBlock: "var(--semantic-dimension-space-control-padding-block-small)",
                          paddingInline: "var(--semantic-dimension-space-padding-large)",
                        })}
                        href=""
                        onClick={(event) => {
                          event.preventDefault();
                          pick(row);
                        }}
                      >
                        <CommandResultContent
                          icon={working ? <SessionMark status="working" /> : <ChatBubbleIcon />}
                        >
                          <Text
                            style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          >
                            {row.name}
                          </Text>
                        </CommandResultContent>
                      </SearchDialog.Result>
                    ))}
                  </CommandGroup>
                ))}
              </SearchDialog.List>
              {!groups.length && (
                <SearchDialog.Message>
                  {held.kind === "failed"
                    ? errorText(held.error)
                    : t(held.kind === "loading" ? "loading" : query.trim() ? "empty" : "recent")}
                </SearchDialog.Message>
              )}
              <SearchDialog.Status />
            </Autocomplete.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, { slot: "below", part: picker.id("sessions"), component: Picker });
});
