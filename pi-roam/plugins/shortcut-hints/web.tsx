import { KeyboardShortcut } from "@earendil-works/elanor-react";
import { defineFacet, type KeyStep, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, createPortal, pageHold, useCommand, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
  appleDevice,
  bindingsOf,
  Commands,
  commandsAt,
  isTextField,
  KeyRules,
  keyLabel,
  pressedOf,
  stepIndexKey,
  useCommandsVersion,
} from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import styles from "./hints.module.css";
import { hints } from "./plugin.ts";

const messages = hints.messages({ en: { choose: "Choose project" } });
const choose: Command = { id: hints.id("choose-project"), title: messages.message("choose") };
const picker = "button[data-coding-where]:enabled";

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  command(self, choose);
  composerPart(self, { slot: "below", part: hints.id("project"), component: ProjectCommand });
  pageHold(self, Advisor);
});

// Bind in the start composer's own scope. Roam owns the picker and its draft state.
function ProjectCommand() {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const start = anchor?.closest("[data-coding-start-composer]");
  useCommand(
    choose,
    start?.querySelector(picker)
      ? () => {
          requestAnimationFrame(() => start.querySelector<HTMLButtonElement>(picker)?.click());
        }
      : undefined,
  );
  return <span hidden ref={setAnchor} />;
}

function Advisor() {
  const [visible, show] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const modifier = (event: KeyboardEvent) => event.key === "Control" || (event.key === "Meta" && appleDevice());
    const down = (event: KeyboardEvent) => {
      if (!modifier(event)) window.clearTimeout(timer);
      else if (!event.repeat && timer === undefined) timer = window.setTimeout(() => show(true), 400);
    };
    const hide = () => {
      window.clearTimeout(timer);
      timer = undefined;
      show(false);
    };
    const up = (event: KeyboardEvent) => {
      if (modifier(event) && !event.ctrlKey && !(event.metaKey && appleDevice())) hide();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  return visible ? <Labels /> : null;
}

const controls = [
  ["pi.coding.new-session", "[data-coding-new]", "row"],
  ["pi.commands.open", "[data-command-menu-button]", "row"],
  ["pi.coding.open-inbox", "[data-coding-inbox-entry]", "row"],
  ["pi.coding.hide-sidebar", "[data-coding-rail-collapse]", "right"],
  ["pi.coding.show-sidebar", "[data-coding-rail-collapse], [data-coding-rail-open]", "right"],
  [choose.id, picker, "right"],
  ["pi.providers.change-model", "[data-composer] [data-providers-model-trigger]", "right"],
  ["mtgr.focus-input.focus", '[data-composer-field] [contenteditable="true"]', "row"],
] as const;

// Roam checks both event.key and event.code. Fold physical overrides like
// [Enter] into the named key's bucket before comparing priority and chords.
function namedStep(step: KeyStep): KeyStep {
  if (step.key.kind === "name") return step;
  const { code } = step.key;
  const key = code === "Space" ? " " : code === "NumpadEnter" ? "Enter" : code;
  const { name } = pressedOf(new KeyboardEvent("keydown", { key, code }));
  return name ? { ...step, key: { kind: "name", name } } : step;
}

function Labels() {
  const apple = appleDevice();
  const bindings = bindingsOf(useRegistry(Commands), useRegistry(KeyRules), apple);
  const byPress = useMemo(() => {
    const index = new Map(bindings.byFirstStep);
    for (const entries of bindings.byFirstStep.values()) {
      const first = entries[0].bound.steps[0];
      if (first.key.kind !== "code") continue;
      const named = namedStep(first);
      if (named.key.kind !== "name") continue;
      const key = stepIndexKey(named, apple);
      index.set(
        key,
        [...(index.get(key) ?? []), ...entries].sort((a, b) => a.order - b.order),
      );
    }
    return index;
  }, [bindings, apple]);
  useCommandsVersion();
  const [, refresh] = useState(0);
  const focused = document.activeElement;
  const composer = focused?.closest("[data-composer]");
  useLayoutEffect(() => {
    const update = () => refresh((n) => n + 1);
    const sizes = new ResizeObserver(update);
    for (const element of document.querySelectorAll("[data-coding-sidebar], [data-composer]")) sizes.observe(element);
    // Stop replaces Send as the run starts or the draft empties, even without a focus change.
    const buttons = new MutationObserver(update);
    if (composer) buttons.observe(composer, { childList: true, subtree: true });
    window.addEventListener("focusin", update);
    window.addEventListener("focusout", update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      sizes.disconnect();
      buttons.disconnect();
      window.removeEventListener("focusin", update);
      window.removeEventListener("focusout", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [composer]);

  if (
    focused?.tagName === "IFRAME" ||
    document.querySelector('[aria-modal="true"], [role="menu"], [data-command-menu]')
  )
    return null;
  const active = commandsAt(focused);
  const field = focused?.closest("[data-message]");
  const indexOf = (step: KeyStep) => stepIndexKey(namedStep(step), apple);
  // The composer handles these bindings itself, before the page dispatcher.
  const reserved = new Set<string>();
  const commands = field ? ["send", "queue"] : [];
  if (field && composer?.querySelector("[data-composer-chat-mode]")) commands.push("chat-mode", "send-other");
  if (composer?.querySelector("[data-composer-stop]")) commands.push("stop");
  for (const name of commands) {
    for (const { steps } of bindings.byCommand.get(`pi.transcript.${name}`) ?? []) {
      if (!steps[1]) reserved.add(indexOf(steps[0]));
    }
  }
  const labels = [];
  for (const [id, selector, position] of controls) {
    const handler = active.find((item) => item.command === id);
    if (!handler || (field && id === "mtgr.focus-input.focus")) continue;
    const binding = bindings.byCommand.get(id)?.find(({ steps, args }) => {
      if (args !== undefined) return false;
      const first = namedStep(steps[0]);
      const key = first.key.kind === "name" ? first.key.name : first.key.code.replace(/^Key/, "").toLowerCase();
      const ctrl = first.ctrl || (!apple && first.mod);
      const meta = first.super || (apple && first.mod);
      if (isTextField(focused) && !ctrl && !first.alt && !meta && !/^f\d+$/.test(key)) return false;
      // Elanor handles formatting and undo before dispatch. Prefer the sidebar chord in the editor.
      if (
        field &&
        (apple ? meta : ctrl) &&
        (/^[biu]$/.test(key) || (key === "z" && !first.alt) || (key === "y" && !apple))
      )
        return false;
      if (field && key === "enter" && (ctrl || meta) && !first.shift) return false;
      if (ctrl && !first.alt && !meta && !first.shift && /^[a-z]$/.test(key) && active.some((item) => item.scope.keeps))
        return false;

      // A live chord wins over its prefix. For identical keys the nearest scope wins,
      // then Roam's binding order (personal, Pi, policy, plugin).
      const index = stepIndexKey(first, apple);
      if (reserved.has(index)) return false;
      const candidates = byPress.get(index) ?? [];
      const live = candidates.filter(({ bound }) => active.some((item) => item.command === bound.command));
      if (!steps[1] && live.some(({ bound }) => bound.steps[1])) return false;
      const second = steps[1] && indexOf(steps[1]);
      const matches = live.filter(({ bound }) => (bound.steps[1] && indexOf(bound.steps[1])) === second);
      for (const { scope } of active) {
        const winner = matches.find(({ bound }) => scope.handlers.has(bound.command));
        if (winner) return winner.bound.command === id;
      }
      return false;
    });
    if (!binding) continue;
    for (const target of document.querySelectorAll(selector)) {
      if (target.closest('[inert], [aria-hidden="true"], [data-pane-kept], :disabled, [aria-disabled="true"]'))
        continue;
      const r = target.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (!r.width || !r.height || !target.contains(document.elementFromPoint(x, y))) continue;
      // Focus Input forwards sidebar presses to the default pane's handler.
      const destination =
        id === "mtgr.focus-input.focus" && focused?.closest("[data-coding-rail]")
          ? commandsAt(null).find((item) => item.command === id)
          : handler;
      if (
        target.closest("[data-composer], [data-coding-start-composer]") &&
        !commandsAt(target).some((item) => item.handler === destination?.handler)
      )
        continue;
      const row = position === "row" && r.width > 120;
      const label = keyLabel(binding.steps, apple);
      const room = label.length * 8 + 14;
      const above =
        !row &&
        (r.right + room > window.innerWidth || document.elementFromPoint(r.right + 20, y)?.closest("button, a"));
      const left = row ? r.right - 8 : above ? Math.max(room, r.right) : r.right + 4;
      const transform = above ? "translate(-100%, -100%)" : row ? "translate(-100%, -50%)" : "translateY(-50%)";
      labels.push(
        <KeyboardShortcut
          key={id}
          aria-hidden="true"
          data-shortcut-hint={id}
          className={styles.hint}
          style={{ left, top: above ? r.top - 2 : y, transform }}
        >
          {label}
        </KeyboardShortcut>,
      );
      break;
    }
  }
  return createPortal(labels, document.body);
}
