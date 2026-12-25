import { Button, Composer, type ComposerSuggestionMatch, Popover } from "@earendil-works/elanor-react";
import { defineFacet, type JsonValue, Translations } from "@earendil-works/pi-roam/v1";
import { useMe, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
  byRank,
  type Found,
  type MentionChip,
  type MentionTypeEntry,
  MentionTypes,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { type TextSourceProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { picker } from "./plugin.ts";
import { counts, record } from "./usage.ts";

const messages = picker.messages({
  en: { skills: "Skills", searching: "Searching…", empty: "No matching skills" },
});
const triggers = [{ character: "$" }] as const;
const truncate = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const secondary = "var(--semantic-color-text-secondary)";
const selected = "var(--semantic-color-background-fill-ghost-neutral-hover)";
type Report = Found<JsonValue>;
type Item = Report["items"][number];

// Roam mounts this source only when $ wins against the other triggers. Use its
// scope, but draw the results ourselves instead of reporting capped plain text.
function Picker(props: TextSourceProps) {
  const match = Composer.useSuggestionMatch(triggers);
  const entry = useRegistry(MentionTypes)?.get("pi.prompt.skill")?.value;
  const me = useMe();
  const account = `mtgr.skill-picker:${me?.kind === "person" ? me.person : "local"}`;
  const [closed, setClosed] = useState(false);
  if (closed || !match || match.query !== props.query || !entry?.page.source) return null;
  return (
    <Skills key={JSON.stringify([account, props.scope])} {...props} account={account}
      match={match} entry={entry} close={() => setClosed(true)} />
  );
}

function Skills({ where, scope, query, account, match, entry, close }: TextSourceProps & {
  account: string;
  match: ComposerSuggestionMatch;
  entry: MentionTypeEntry;
  close: () => void;
}) {
  const { t } = useMessages(messages);
  const { insert } = Composer.useActions<MentionChip>();
  const [usage, setUsage] = useState(new Map<string, number>());
  useEffect(() => {
    void counts(account).then(setUsage);
  }, [account]);
  const [found, setFound] = useState<Report>();
  const [checked, setChecked] = useState(new Map<string, Item | undefined>());
  const report = useCallback((result: Report) => {
    setFound(result);
    setChecked(new Map());
  }, []);
  const list = useId();
  const [highlight, setHighlight] = useState<{ query: string; name: string }>();
  const [anchor] = useState(() => {
    const selection = window.getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  });
  const { source: Source, icon: Icon } = entry.page;
  const source = { base: true, purpose: "insert", where, scope } as const;
  const { results, checks } = useMemo(() => {
    if (!found?.done || found.query !== query) return { checks: [] };
    const items = [...found.items];
    if (query) return { results: items.sort(byRank), checks: [] };
    const rank = (a: string, b: string) => (usage.get(b) ?? 0) - (usage.get(a) ?? 0) || a.localeCompare(b);
    // Roam caps searches at 20. Only restore a favorite if the current folder still offers it.
    const missing = items.length < 20 ? [] : [...usage.keys()].filter(
      name => !checked.has(name) && !items.some(item => item.label === name),
    );
    for (const item of checked.values()) if (item) items.push(item);
    return { results: items.sort((a, b) => rank(a.label, b.label)), checks: missing.sort(rank).slice(0, 8) };
  }, [found, query, checked, usage]);
  // Each lookup scans the catalog. Yield between batches, including when every name was a miss.
  const batch = useMemo(() => {
    const answers = new Map<string, Item | undefined>();
    let frame = 0;
    function receive(answer: Report) {
      if (!answer.done) return;
      answers.set(answer.query, answer.items.find(item => item.label === answer.query));
      if (answers.size === checks.length && !frame)
        frame = requestAnimationFrame(() => setChecked(previous => new Map([...previous, ...answers])));
    }
    return { receive, cancel: () => cancelAnimationFrame(frame) };
  }, [checks]);
  useLayoutEffect(() => batch.cancel, [batch]);
  const active = Math.max(
    0,
    results?.findIndex((item) => highlight?.query === query && highlight.name === item.label) ?? 0,
  );
  function pick({ label, subject }: Item, count = true) {
    const inserted = insert(
      { kind: "mention", id: crypto.randomUUID(), type: entry.type.name, label, subject },
      { at: match.range, space: count },
    );
    if (inserted && count) record(account, label);
  }
  useLayoutEffect(() => {
    const editor =
      anchor?.startContainer.parentElement?.closest<HTMLElement>("[contenteditable]") ??
      document.activeElement;
    if (!(editor instanceof HTMLElement) || !editor.isContentEditable) return;
    const current = results?.[active];
    const option = `${list}-${active}`;
    editor.setAttribute("aria-controls", list);
    if (current) editor.setAttribute("aria-activedescendant", option);
    const keys = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key === "Escape") close();
      else if (event.key === "Enter" || event.key === "Tab") {
        if (current) pick(current);
        else if (results) return;
      } else if (results?.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const next = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
        setHighlight({ query, name: results[next]!.label });
        document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Send moves focus out of the field. Resolve an exact name before blur
    // unmounts this source, without treating it as a picker selection.
    const send = editor.closest("[data-composer-field]")?.querySelector("[data-composer-send]");
    const exact = results?.find((item) => item.label === query);
    const commit = (event: Event) => {
      if (exact && event instanceof PointerEvent && event.button === 0) pick(exact, false);
    };
    editor.addEventListener("keydown", keys, true);
    send?.addEventListener("pointerdown", commit, true);
    return () => {
      editor.removeEventListener("keydown", keys, true);
      send?.removeEventListener("pointerdown", commit, true);
      editor.removeAttribute("aria-controls");
      editor.removeAttribute("aria-activedescendant");
    };
  });
  if (!Source || !anchor) return null;
  return (
    <>
      <Source {...source} query={query} report={report} />
      {checks.map(name => (
        <Source key={name} {...source} query={name} report={batch.receive} />
      ))}
      <Popover.Root open modal={false}>
        <Popover.Portal>
          <Popover.Positioner
            anchor={anchor}
            align="start"
            side="top"
            sideOffset={4}
            collisionAvoidance={{ fallbackAxisSide: "none" }}
          >
            <Popover.Popup
              initialFocus={false}
              finalFocus={false}
              role="presentation"
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              style={{
                width: "min(40rem, var(--available-width), calc(100vw - 16px))",
                maxHeight: "min(42dvh, var(--available-height))",
                overflowY: "auto",
                overscrollBehavior: "contain",
                padding: 4,
              }}
            >
              <div style={{ padding: "6px 8px", color: secondary }}>{t("skills")}</div>
              <div role="listbox" id={list} aria-label={t("skills")}>
                {results?.map((item, index) => (
                  <Button
                    hierarchy="tertiary"
                    iconStart={<Icon />}
                    tabIndex={-1}
                    role="option"
                    id={`${list}-${index}`}
                    aria-selected={index === active}
                    key={item.key}
                    onPointerMove={(event) => {
                      if (event.pointerType === "mouse" && active !== index)
                        setHighlight({ query, name: item.label });
                    }}
                    onClick={() => pick(item)}
                    style={{ width: "100%", background: index === active ? selected : "transparent" }}
                  >
                    <span style={{ ...truncate, flexShrink: 0, maxWidth: "85%" }}>{item.label}</span>
                    <span style={{ ...truncate, marginInlineStart: "auto", color: secondary }}>{item.hint}</span>
                  </Button>
                ))}
              </div>
              {!results?.length && (
                <output style={{ display: "block", padding: 8 }}>
                  {results ? (found?.error ?? t("empty")) : t("searching")}
                </output>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, {
    slot: "suggestions",
    part: picker.id("skills"),
    trigger: triggers[0],
    completes: { kind: "text", title: messages.message("skills"), source: Picker },
  });
});
