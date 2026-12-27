import { contribute, defineFacet, type EpochMs } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import type { ComponentEntry } from "@earendil-works/pi-roam/v1/web/kit";
import {
  Composer,
  type ComposerProps,
  SessionComposer,
  Transcript,
  type TranscriptProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useLayoutEffect, useRef } from "react";
import { readDelay } from "./plugin.ts";
import styles from "./read.module.css";

// Roam reports each timestamp only once. Keep it pending across blur and scroll,
// but never carry it into another conversation or acknowledge a newer answer on send.
function wrappers(NativeTranscript: ComponentType<TranscriptProps>, NativeComposer: ComponentType<ComposerProps>) {
  const pending = new Map<string, { read: () => void; upload: (() => void) | undefined }>();

  function Reading({ onShown, ...props }: TranscriptProps) {
    const scope = useRef<HTMLDivElement>(null);
    const show = useRef<(at: EpochMs) => void>(() => {});
    const key = `${props.session}/${props.conversation}`;
    useLayoutEffect(() => {
      if (!onShown) return;
      let active = true;
      let frame = 0;
      let retry = 0;
      let start: number | undefined;
      let scroller: HTMLElement | null = null;
      let read: (() => void) | undefined;
      const reset = () => {
        cancelAnimationFrame(frame);
        clearTimeout(retry);
        start = undefined;
      };
      const check = () => {
        cancelAnimationFrame(frame);
        clearTimeout(retry);
        if (!read || !scroller || !document.hasFocus() || document.hidden || !scroller.clientHeight) {
          start = undefined;
          return;
        }
        // Roam uses a reversed column on browsers without scroll anchoring.
        const end = scroller.hasAttribute("data-reversed") ? 0 : scroller.scrollHeight - scroller.clientHeight;
        if (end - scroller.scrollTop > scroller.clientHeight / 4) {
          start = undefined;
          return;
        }
        // A sheet can cover a mounted transcript without changing document focus or layout.
        const { left, top, width, height } = scroller.getBoundingClientRect();
        if (!scroller.contains(document.elementFromPoint(left + width / 2, top + height / 2))) {
          start = undefined;
          retry = window.setTimeout(check, 200);
          return;
        }
        const now = performance.now();
        start ??= now;
        if (now - start >= 1500) read();
        else frame = requestAnimationFrame(check);
      };
      const resize = new ResizeObserver(check);
      const clear = () => {
        reset();
        resize.disconnect();
        scroller?.removeEventListener("scroll", check);
        if (pending.get(key)?.read === read) pending.delete(key);
        read = undefined;
      };
      show.current = (at) => {
        // Roam calls send only once the files land. An answer shown while a
        // submitted message waits for uploads cannot belong to that reply.
        const waiting = scope.current?.closest("[data-attach-drop]")?.querySelector("[data-upload-waiting]");
        const previous = pending.get(key);
        clear();
        scroller = scope.current?.querySelector<HTMLElement>("[data-transcript-scroller]") ?? null;
        if (!scroller) return onShown(at);
        const acknowledge = () => {
          if (!active) return;
          // A send may settle after the next answer arrived. Report only the
          // captured timestamp and leave the new answer's timer alone.
          if (read === acknowledge) clear();
          onShown(at);
        };
        read = acknowledge;
        pending.set(key, { read, upload: waiting ? previous?.upload : read });
        scroller.addEventListener("scroll", check);
        resize.observe(scroller);
        const content = scroller.querySelector("[data-selectable]");
        if (content) resize.observe(content, { box: "border-box" });
        check();
      };
      window.addEventListener("blur", reset);
      window.addEventListener("focus", check);
      document.addEventListener("visibilitychange", check);
      return () => {
        active = false;
        clear();
        window.removeEventListener("blur", reset);
        window.removeEventListener("focus", check);
        document.removeEventListener("visibilitychange", check);
      };
    }, [key, onShown]);
    if (!onShown) return <NativeTranscript {...props} />;
    return (
      <div ref={scope} className={styles.scope}>
        <NativeTranscript {...props} onShown={(at) => show.current(at)} />
      </div>
    );
  }

  function Reply(props: ComposerProps) {
    const { session, conversation } = props.where;
    if (!session || !conversation) return <NativeComposer {...props} />;
    const send: ComposerProps["send"] = async (...args) => {
      const answer = pending.get(`${session}/${conversation}`);
      const hasFile = args[0].some((part) => typeof part !== "string" && part.type === "pi.files.file");
      const read = hasFile ? answer?.upload : answer?.read;
      const result = await props.send(...args);
      // SessionComposer returns null from submit, undefined for local /compact.
      if (result === null) read?.();
      return result;
    };
    return <NativeComposer {...props} send={send} />;
  }
  return [componentOf(Transcript, Reading, { replaces: true }), componentOf(Composer, Reply, { replaces: true })];
}

export default defineFacet((host) => {
  // Facet contributions are available before this host-lifetime object goes live.
  // Capture both native components before publishing our own replacements.
  contribute(host, readDelay.id("wrap"), (self) => {
    const registry = self.registry(Components);
    const entries = self.writable<readonly ComponentEntry[]>([]);
    self.contribute(Components, entries);
    self.onLive(async (ctx) => {
      const watch = await registry.watch(ctx);
      let publishing = false;
      let captured: { transcript: ComponentEntry; composer: ComponentEntry; entries: ComponentEntry[] } | undefined;
      const update = (components: typeof watch.value) => {
        const transcript = components.get(Transcript.name);
        const composer = components.get(Composer.name);
        const session = components.get(SessionComposer.name);
        if (entries.value.length) {
          // Ignore our own publication. On subsequent changes withdraw first:
          // the composed registry hides competing replacements and native reloads.
          if (!publishing || transcript?.value !== entries.value[0] || composer?.value !== entries.value[1])
            entries.set([]);
          publishing = false;
          return;
        }
        if (
          !session ||
          !transcript ||
          !composer ||
          session.value.replaces ||
          transcript.value.replaces ||
          composer.value.replaces ||
          transcript.plugin !== session.plugin ||
          composer.plugin !== session.plugin
        ) {
          captured = undefined;
          return;
        }
        // Keep the mounted editor and pending timer when only unrelated entries changed.
        if (captured?.transcript !== transcript.value || captured.composer !== composer.value) {
          captured = {
            transcript: transcript.value,
            composer: composer.value,
            entries: wrappers(
              transcript.value.component as ComponentType<TranscriptProps>,
              composer.value.component as ComponentType<ComposerProps>,
            ),
          };
        }
        publishing = true;
        entries.set(captured.entries);
      };
      watch.start(async (event) => {
        if (event.kind === "value") update(event.value);
      });
      update(watch.value);
      await watch.closed;
    });
  });
});
