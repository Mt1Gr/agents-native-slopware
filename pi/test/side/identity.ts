import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function identity(pi: ExtensionAPI) {
  pi.registerTool({
    name: "nested_read",
    label: "Nested read",
    description: "Read the sample through Pi.",
    parameters: Type.Object({}),
    async execute(_id, _args, _signal, _update, ctx) {
      return (await ctx.executeTool("read", { path: "sample.txt" })).result;
    },
  });
  pi.registerTool({
    name: "session_identity",
    label: "Session identity",
    description: "Return this session's ID.",
    parameters: Type.Object({}),
    async execute(_id, _args, _signal, _update, ctx) {
      pi.appendEntry("identity-check", {});
      return { content: [{ type: "text", text: ctx.sessionManager.getSessionId() }], details: {} };
    },
  });
}
