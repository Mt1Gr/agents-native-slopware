import { appendFileSync, writeFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, MouseRegion, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

export default function fixture(pi: ExtensionAPI) {
  for (const name of [
    "mcp__playwright__browser_tabs",
    "mcp__playwright__browser_evaluate",
    "mcp__docs__lookup",
    "lint_project",
  ]) {
    pi.registerTool({
      name,
      label: name,
      description: name,
      parameters: Type.Object({ fail: Type.Optional(Type.Boolean()) }),
      renderResult:
        name === "lint_project"
          ? (result) => new Text(`Lint report: ${result.content.find((c) => c.type === "text")?.text}`, 0, 0)
          : undefined,
      async execute(_, { fail }) {
        if (fail) throw new Error("evaluation failed");
        return { content: [{ type: "text", text: `result from ${name}` }], details: {} };
      },
    });
  }
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (name !== "codemode" || !base?.renderResult) return base;
    const { renderResult } = base;
    return {
      ...base,
      renderResult(result, options, theme, ctx) {
        return renderResult(result, options, theme, {
          ...ctx,
          invalidate() {
            appendFileSync("redraws.log", `${Date.now()} ${ctx.toolCallId}\n`);
            ctx.invalidate();
          },
        });
      },
    };
  });
  pi.on("session_start", (_, ctx) => ctx.ui.setHiddenThinkingLabel("Reasoning folded"));
  pi.registerEntryRenderer("checkpoint", () => new Text("Review checkpoint", 1, 0));
  pi.registerEntryRenderer(
    "trace",
    (entry, { expanded }) => new Text(`${expanded ? "Full" : "Short"} entry ${entry.data}`),
  );
  pi.registerMessageRenderer("trace", (msg, { expanded }) => {
    if (!expanded) return new Text(`Short message ${msg.content}`, 1, 0);
    const box = new Box(1, 0);
    box.addChild(new Text(`Full message ${msg.content}`, 0, 0));
    return box;
  });
  pi.registerMessageRenderer("action", (msg) => {
    const label = new Text(`Choose ${msg.content}`, 1, 0);
    return new MouseRegion(label, (event) => {
      if (event.type !== "click") return;
      label.setText(`Selected ${msg.content}`);
      return { handled: true };
    });
  });
  pi.registerTool({
    name: "report",
    label: "Report",
    description: "Generate report",
    renderShell: "self",
    parameters: Type.Object({ id: Type.String() }),
    async execute(_, { id }) {
      return { content: [{ type: "text", text: `raw ${id}` }], details: { id } };
    },
    renderCall(args) {
      return new Text(`Generating ${args.id}`);
    },
    renderResult(result, { expanded }) {
      return new Text(`${expanded ? "Full" : "Short"} report ${result.details.id}`);
    },
  });
  pi.registerTool({
    name: "diagnose",
    label: "Diagnose",
    description: "Run diagnostics",
    parameters: Type.Object({ query: Type.String() }),
    async execute() {
      return {
        content: [
          { type: "text", text: "Warning: incomplete scan" },
          { type: "text", text: Array.from({ length: 12 }, (_, i) => `sample ${i + 1}`).join("\n") },
        ],
        details: {},
      };
    },
  });
  pi.registerTool({
    name: "inspect",
    label: "Inspect",
    description: "Inspect a job",
    parameters: Type.Object({ retry: Type.Boolean() }),
    async execute(_, { retry }) {
      if (retry) throw new Error("job failed");
      return { content: [{ type: "text", text: "job details" }], details: {} };
    },
    renderCall(args, _theme, ctx) {
      if (ctx.expanded && !args.retry) throw new Error("broken header");
      return new Text("Inspect job", 0, 0);
    },
    renderResult(_result, _options, _theme, ctx) {
      if (!ctx.isError) return new Text("Original job details", 0, 0);
      const button = new Text("Retry job", 0, 0);
      return Object.assign(button, {
        handleMouse(event: { type: string }) {
          if (event.type !== "click") return;
          button.setText("Retry selected");
          return { handled: true };
        },
      });
    },
  });
  pi.on("message_end", ({ message }) => {
    if (
      message.role === "assistant" &&
      message.content.some((c) => c.type === "toolCall" && c.arguments.code === 'text("during stream")')
    ) {
      pi.appendEntry("checkpoint");
    }
  });
  pi.registerProvider("test-images", {
    baseUrl: "http://127.0.0.1",
    apiKey: "fixture",
    models: [
      {
        type: "image",
        api: "pixel",
        id: "pixel",
        name: "Pixel",
        input: ["text"],
        output: ["image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    images: {
      pixel: {
        async generateImages({ api, provider, id }, context) {
          const cancelled = context.input.some((c) => c.type === "text" && c.text === "cancel");
          const billed = context.input.some((c) => c.type === "text" && c.text === "billed");
          return {
            api,
            provider,
            model: id,
            timestamp: Date.now(),
            stopReason: cancelled ? "aborted" : "stop",
            usage: billed
              ? {
                  input: 1,
                  output: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                  totalTokens: 2,
                  cost: { input: 0, output: 0.25, cacheRead: 0, cacheWrite: 0, total: 0.25 },
                }
              : undefined,
            output: cancelled
              ? []
              : [
                  {
                    type: "image",
                    mimeType: "image/png",
                    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                  },
                ],
          };
        },
      },
    },
  });
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "codemode" || typeof event.input.code !== "string") return;
    if (event.input.code === 'await tools.read({path:"before.txt"})') ctx.ui.notify("Review only", "warning");
    if (event.input.code === 'text("checkpoint")') pi.appendEntry("checkpoint");
    if (event.input.code.includes("unsaved-log")) {
      // Force a real ENOTDIR in this sandbox's output writer.
      process.env.TMPDIR = `${process.cwd()}/models.json`;
    }
    if (event.input.code === 'text("notice")') {
      pi.sendMessage(
        { customType: "notice", content: "Review required before release", display: true },
        { triggerTurn: false },
      );
    }
    if (event.input.code === 'text("confirm")') {
      ctx.ui.notify("Approval pending", "warning");
      if (!(await ctx.ui.confirm("Approve test operation?", "Sandbox only")))
        return { block: true, reason: "Declined by reviewer" };
    }
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolCallId === "call_fast") writeFileSync("fast-result.json", JSON.stringify(event.result));
  });
  pi.on("session_before_compact", ({ branchEntries, preparation }) => {
    const retained = branchEntries.find(
      (e) =>
        e.type === "message" &&
        e.message.role === "assistant" &&
        e.message.content.some(
          (c) => c.type === "toolCall" && c.arguments.code === 'await tools.read({path:"retained.txt"})',
        ),
    );
    if (retained)
      return {
        compaction: {
          summary: "Earlier scripts summarized.",
          firstKeptEntryId: retained.id,
          tokensBefore: preparation.tokensBefore,
        },
      };
  });
  pi.registerCommand("jump", {
    description: "Navigate to an existing session entry",
    async handler(id, ctx) {
      await ctx.navigateTree(id, { summarize: false });
    },
  });
}
