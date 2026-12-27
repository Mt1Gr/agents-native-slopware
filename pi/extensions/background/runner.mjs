import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import {
  AssistantEntry,
  configure,
  createRegistry,
  defineDoc,
  defineExtension,
  defineSignal,
  defineTool,
  GenerationTask,
  Harness,
  hook,
  LiveDoc,
  ToolTask,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { obj, str } from "@earendil-works/pi-schema";
import { SubscriptionRequired } from "./models.mjs";

const Assignment = defineDoc({
  kind: "schedule.assignment",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({}),
  checkpointWhen: () => true,
});
const Answer = defineSignal({ name: "schedule.answer", version: 1, schema: str() });
const ask = defineTool({
  name: "ask_supervisor",
  description: "Ask the supervisor a question and wait for their reply.",
  parameters: obj({ question: str() }),
  executionMode: "sequential",
  replay: "safe",
  async execute(_, api, ctx) {
    const answer = await api.readSignal(Answer, "reply", ctx);
    return { output: [{ type: "text", text: answer.value }] };
  },
});

export async function openRunner({ path, models, tools, job, activity, question, round, toolOutput, beforeRequest }) {
  const paused = Promise.withResolvers();
  paused.promise.catch(() => {});
  // Keep an auth failure out of Durable's terminal response classifier. The owner
  // closes the harness on rejection; its abort releases this in-flight request.
  models.onAuthLoss?.((signal) => {
    if (signal?.aborted) return;
    paused.reject(new SubscriptionRequired());
    return new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
  });
  const registry = createRegistry();
  registry.install(
    defineExtension({
      name: "schedule",
      tools: [...tools, ask],
      hooks: [
        hook(GenerationTask, {
          beforeRequest() {
            beforeRequest?.();
          },
          afterResponse(message, api) {
            if (message.stopReason === "toolUse" && message.content.some((block) => block.type === "toolCall"))
              round(message.model, api.taskId);
          },
        }),
        hook(ToolTask, {
          afterTool(call, result) {
            const output = result.output
              .filter((block) => block.type === "text")
              .map((block) => block.text)
              .join("\n");
            toolOutput?.(call.name, output);
          },
          async beforeTool(call, api, ctx) {
            if (call.name !== ask.name) {
              activity(call.name);
              return;
            }
            // Durable reruns sleeping gates on reopen, with the same task ID.
            if (await api.readSignal(Answer, "reply", ctx)) return;
            question(String(api.taskId), call.arguments.question);
            return { sleep: { signals: [Answer.key("reply")] } };
          },
        }),
      ],
    }),
  );
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    {
      models,
      registry,
      env: ({ cwd }) => new NodeExecutionEnv({ cwd }),
      settings: { steeringMode: "all", afterFailedRun: "withdraw" },
    },
    context,
  );
  try {
    const root = await harness.root(context);
    const first = await root.commit(async (tx) => {
      const prior = await tx.submissionByRequest(root.id, job.run);
      if (prior) {
        if (job.pendingModel) await configure(tx, root.id, { model: { provider: job.provider, modelId: job.model } });
        return prior.id;
      }
      await configure(tx, root.id, {
        model: { provider: job.provider, modelId: job.model },
        cwd: job.cwd,
        maxTurns: job.maxTurns ?? null,
      });
      const state = await tx.doc(Assignment, root.id);
      const id = await root.admit(tx, {
        type: "input",
        content: job.prompt,
        requestId: job.run,
        whenBusy: "reject",
      });
      state.first = state.last = id;
      return id;
    }, context);

    // A steer admitted while the final response streams can receive its own answer.
    // Keep that submission part of this assignment even across a restart.
    async function finish(id) {
      const submission = await harness.submission(id, context);
      const result = await submission.wait(context);
      if (result.status !== "done") throw new Error([result.reason, result.detail].filter(Boolean).join(": "));
      const state = await harness.snapshot(Assignment, root.id, context);
      if (state.first === first && state.last !== id) return finish(state.last);
      const entry = await root.commit((tx) => tx.entry(AssistantEntry, result.answer), context);
      return entry.model[0].content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
    }

    const done = Promise.race([finish(first), paused.promise]);
    done.catch(() => {}); // Closing suspends the work but rejects this handle's pending wait.
    return {
      done,
      pause() {
        paused.reject(new SubscriptionRequired());
      },
      async answer(id, text) {
        const status = await harness.signal(Number(id), Answer, "reply", text, context);
        if (status !== "delivered" && status !== "duplicate") throw new Error(`Question ${id}: ${status}`);
      },
      async steer(text, id) {
        await root.commit(async (tx) => {
          const requestId = `steer:${job.run}:${id}`;
          if (await tx.submissionByRequest(root.id, requestId)) return;
          const state = await tx.doc(Assignment, root.id);
          const live = await tx.doc(LiveDoc, root.id);
          if (state.first !== first || !live.run?.inputs.length) throw new Error("Assignment ended");
          state.last = await root.admit(tx, {
            type: "input",
            content: text,
            requestId,
            whenBusy: "steer",
            whenIdle: "reject",
          });
        }, context);
      },
      async model(provider, modelId) {
        await root.configure({ model: { provider, modelId } }, context);
      },
      async stop() {
        await root.abort(context);
      },
      async close() {
        await harness.close(context);
      },
    };
  } catch (error) {
    await harness.close(context);
    throw error;
  }
}

// Stop a suspended conversation without giving pending tasks access to tools or credentials.
export async function discardRun(path) {
  const { createModels } = await import("@earendil-works/pi-ai/models");
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    {
      models: createModels(),
      registry: createRegistry(),
    },
    context,
  );
  try {
    await (await harness.root(context)).abort(context);
  } finally {
    await harness.close(context);
  }
}
