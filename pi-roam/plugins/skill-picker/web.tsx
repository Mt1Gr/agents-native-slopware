import { Composer, type ComposerSuggestionMatch, Popover } from "@earendil-works/elanor-react";
import { defineFacet, type JsonValue, Translations } from "@earendil-works/pi-roam/v1";
import { useMe, useMessages, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
  byRank,
  type Found,
  type MentionChip,
  type MentionTypeEntry,
  MentionTypes,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { ComposerParts, composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import styles from "./picker.module.css";
import { picker } from "./plugin.ts";
import { counts, record } from "./usage.ts";

const messages = picker.messages({
  en: {
    skills: "Skills",
    templates: "Prompt templates",
    both: "Skills and prompt templates",
    searching: "Searching…",
    empty: "No matching skills",
    none: "No matching skills or templates",
  },
});
const triggers = [{ character: "$" }] as const;
type SkillReport = Found<JsonValue>;
type TemplateReport = Parameters<TextSourceProps["report"]>[0];
type Report = SkillReport | TemplateReport;
type Item = Report["items"][number];
const keyOf = (item: Item) => ("insert" in item ? `/${item.label}` : item.label);

function useTemplates() {
  const part = useRegistry(ComposerParts)?.get("pi.prompt.templates")?.value;
  return part?.slot === "suggestions" && part.trigger.character === "/" && part.completes.kind === "text"
    ? part.completes
    : undefined;
}

function EmptySource({ report, query }: TextSourceProps) {
  useEffect(() => report({ query, done: true, items: [] }), [report, query]);
  return null;
}

// Roam merges slash contributions and has no per-source filter. Keep the original
// for $ and restore it when the last composer unmounts. Leave frozen hosts alone.
type Templates = NonNullable<ReturnType<typeof useTemplates>>;
const redirected = new WeakMap<Templates, { source: Templates["source"]; users: number }>();
function RedirectTemplates() {
  const templates = useTemplates();
  useLayoutEffect(() => {
    if (!templates) return;
    const state = redirected.get(templates) ?? { source: templates.source, users: 0 };
    if (!Reflect.set(templates, "source", EmptySource)) return;
    redirected.set(templates, state);
    state.users++;
    return () => {
      if (--state.users) return;
      if (templates.source === EmptySource) Reflect.set(templates, "source", state.source);
      redirected.delete(templates);
    };
  }, [templates]);
  return null;
}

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
    <Matches
      key={JSON.stringify([account, props.scope])}
      {...props}
      account={account}
      match={match}
      entry={entry}
      close={() => setClosed(true)}
    />
  );
}

function Matches({
  where,
  scope,
  query,
  account,
  match,
  entry,
  close,
}: TextSourceProps & {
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
  const templates = useTemplates();
  const Template =
    match.range.start === 0 && templates ? (redirected.get(templates)?.source ?? templates.source) : undefined;
  const skills = useMatches(query, usage, false);
  const prompts = useMatches(query, usage, true);
  const list = useId();
  const [highlight, setHighlight] = useState<{ query: string; name: string }>();
  const [anchor] = useState(() => {
    const selection = window.getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  });
  const { source: Source, icon: Icon } = entry.page;
  const source = { base: true, purpose: "insert", where, scope } as const;
  const title = t(Template ? "both" : "skills");
  const templatesHere = Template ? prompts.items : [];
  const ranked = skills.items && templatesHere ? [...skills.items, ...templatesHere] : undefined;
  ranked?.sort(
    query
      ? byRank
      : (a, b) => (usage.get(keyOf(b)) ?? 0) - (usage.get(keyOf(a)) ?? 0) || a.label.localeCompare(b.label),
  );
  // Map insertion order keeps the best match first, including for Enter.
  const groups = ranked && Array.from(Map.groupBy(ranked, (item) => ("insert" in item ? "templates" : "skills")));
  const results = groups?.flatMap(([, items]) => items);
  let row = 0;
  const active = Math.max(
    0,
    results?.findIndex((item) => highlight?.query === query && highlight.name === keyOf(item)) ?? 0,
  );
  function pick(item: Item, count = true) {
    const inserted = insert(
      "insert" in item
        ? item.insert
        : { kind: "mention", id: crypto.randomUUID(), type: entry.type.name, label: item.label, subject: item.subject },
      { at: match.range, space: count },
    );
    if (inserted && count) record(account, keyOf(item));
  }
  useLayoutEffect(() => {
    const editor =
      anchor?.startContainer.parentElement?.closest<HTMLElement>("[contenteditable]") ?? document.activeElement;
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
        setHighlight({ query, name: keyOf(results[next]!) });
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
      <Source {...source} query={query} report={skills.report} />
      {skills.checks.map((name) => (
        <Source key={name} {...source} query={name} report={skills.receive} />
      ))}
      {Template && <Template where={where} scope={scope} query={query} report={prompts.report} />}
      {Template &&
        prompts.checks.map((name) => (
          <Template key={name} where={where} scope={scope} query={name} report={prompts.receive} />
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
              className={styles.popup}
            >
              <div role="listbox" id={list} aria-label={title} className={styles.list}>
                {groups?.map(([kind, items]) => (
                  <fieldset key={kind}>
                    <legend className={styles.heading}>{t(kind)}</legend>
                    {items.map((item) => {
                      const index = row++;
                      return (
                        <button
                          type="button"
                          className={styles.item}
                          tabIndex={-1}
                          role="option"
                          id={`${list}-${index}`}
                          aria-selected={index === active}
                          key={keyOf(item)}
                          onPointerMove={(event) => {
                            if (event.pointerType === "mouse" && active !== index)
                              setHighlight({ query, name: keyOf(item) });
                          }}
                          onClick={() => pick(item)}
                        >
                          {"insert" in item ? <span>/</span> : <Icon />}
                          <span className={styles.details}>
                            <span className={styles.label}>{item.label}</span>
                            <span className={styles.hint}>{item.hint}</span>
                          </span>
                        </button>
                      );
                    })}
                  </fieldset>
                ))}
              </div>
              {!results?.length && (
                <output style={{ display: "block", padding: "var(--semantic-dimension-space-padding-medium)" }}>
                  {results ? (skills.error ?? prompts.error ?? t(Template ? "none" : "empty")) : t("searching")}
                </output>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

function useMatches(query: string, usage: Map<string, number>, templates: boolean) {
  const [found, setFound] = useState<Report>();
  const [checked, setChecked] = useState(new Map<string, Item | undefined>());
  const report = useCallback((result: Report) => {
    setFound(result);
    setChecked(new Map());
  }, []);
  // Roam caps each source at 20. Recheck favorites against this folder before showing them.
  const checks = useMemo(() => {
    if (query || !found?.done || found.query !== query || found.items.length < 20) return [];
    return [...usage.keys()]
      .filter((key) => key.startsWith("/") === templates)
      .sort((a, b) => usage.get(b)! - usage.get(a)!)
      .map((key) => (templates ? key.slice(1) : key))
      .filter((name) => !checked.has(name) && !found.items.some((item) => item.label === name))
      .slice(0, 8);
  }, [found, query, checked, usage, templates]);
  // Each lookup scans the catalog. Yield between batches, including when every name was a miss.
  const batch = useMemo(() => {
    const answers = new Map<string, Item | undefined>();
    let frame = 0;
    function receive(answer: Report) {
      if (!answer.done) return;
      answers.set(
        answer.query,
        answer.items.find((item) => item.label === answer.query),
      );
      if (answers.size === checks.length && !frame)
        frame = requestAnimationFrame(() => setChecked((previous) => new Map([...previous, ...answers])));
    }
    return { receive, cancel: () => cancelAnimationFrame(frame) };
  }, [checks]);
  useLayoutEffect(() => batch.cancel, [batch]);
  const items = found?.done && found.query === query ? [...found.items] : undefined;
  if (items && !query) for (const item of checked.values()) if (item) items.push(item);
  return { items, checks, report, receive: batch.receive, error: found?.error };
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, { slot: "below", part: picker.id("redirect"), component: RedirectTemplates });
  composerPart(self, {
    slot: "suggestions",
    part: picker.id("skills"),
    trigger: triggers[0],
    completes: { kind: "text", title: messages.message("skills"), source: Picker },
  });
});
