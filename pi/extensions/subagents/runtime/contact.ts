import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Type, type Static } from "typebox";
import { read, save } from "./store.ts";

const text = Type.String({ pattern: "\\S" });
const params = Type.Object({
  reason: Type.Enum(["need_decision", "interview_request", "progress_update"], { type: "string" }),
  message: Type.Optional(text),
  interview: Type.Optional(
    Type.Object({
      title: Type.Optional(text),
      description: Type.Optional(text),
      questions: Type.Array(
        Type.Object({
          id: text,
          question: text,
          context: Type.Optional(text),
          type: Type.Enum(["text", "single", "multi", "image", "info"], { type: "string" }),
          options: Type.Optional(Type.Array(text, { minItems: 1, uniqueItems: true })),
        }),
        { minItems: 1 },
      ),
    }),
  ),
});
export const answer = Type.Union([
  text,
  Type.Object({
    responses: Type.Array(
      Type.Object({
        id: text,
        value: Type.Union([text, Type.Array(text, { uniqueItems: true })]),
      }),
    ),
  }),
]);
export type Answer = Static<typeof answer>;
export type Contact = Static<typeof params> & { id: string; expires?: number };

export function reply(dir: string, request: Contact, value: Answer) {
  if (!request.expires || request.expires <= Date.now()) throw Error("No live question.");
  if (request.interview) {
    const questions = request.interview.questions.filter((q) => q.type !== "info");
    if (typeof value === "string" || value.responses.length !== questions.length)
      throw Error("Provide one response per non-info question.");
    for (const q of questions) {
      const v = value.responses.find((r) => r.id === q.id)?.value;
      if (
        v === undefined ||
        Array.isArray(v) !== (q.type === "multi") ||
        (q.options && ![v].flat().every((choice) => q.options!.includes(choice)))
      )
        throw Error(`Invalid answer for ${q.id}.`);
    }
  } else if (typeof value !== "string") throw Error("Answer the decision with text.");
  if (!save(dir, `reply-${request.id}`, value, true)) throw Error("Question already closed.");
}

export function registerContact(pi: ExtensionAPI, dir: string, publish: (request?: Contact) => void) {
  pi.registerTool<typeof params, { id: string }>({
    name: "contact_supervisor",
    label: "Contact supervisor",
    executionMode: "sequential",
    description:
      "Ask the parent for a decision (message) or an interview (questions with unique IDs). Progress updates replace the last update without waiting. Return final results normally.",
    parameters: params,
    async execute(_, p, signal) {
      signal?.throwIfAborted();
      const id = randomUUID();
      if (p.reason === "interview_request") {
        const qs = p.interview?.questions;
        if (
          !qs ||
          new Set(qs.map((q) => q.id)).size !== qs.length ||
          qs.some((q) => (q.type === "single" || q.type === "multi") !== !!q.options)
        )
          throw Error("Supply unique question IDs and options only for choice questions.");
      } else if (!p.message || p.interview) throw Error("Supply a message without an interview.");
      if (p.reason === "progress_update") {
        publish({ ...p, id });
        return { content: [{ type: "text", text: "Progress recorded." }], details: { id } };
      }
      const expires = Date.now() + 600_000;
      const key = `reply-${id}` as const;
      publish({ ...p, id, expires });
      try {
        for (;;) {
          const result = read(dir, key);
          if (result)
            return {
              content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result) }],
              details: { id },
            };
          if (Date.now() >= expires || read(dir, "result")) throw Error("Supervisor request expired.");
          await sleep(200, undefined, { signal });
        }
      } finally {
        // An answer and cancellation compete for the same write-once record.
        save(dir, key, null, true);
        publish();
      }
    },
  });
}
