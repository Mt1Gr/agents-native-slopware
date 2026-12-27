import { contentText, type Message } from "@earendil-works/pi-ai";
import {
  convertToLlm,
  createAgentSession,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
  parseArgs,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

export function watchMain(pi: ExtensionAPI, refresh: () => void) {
  const calls = new Map<string, { tool: string; args: unknown; state: string; output?: string }>();
  pi.on("tool_execution_start", (event) => {
    calls.set(event.toolCallId, { tool: event.toolName, args: event.args, state: "running" });
    refresh();
  });
  pi.on("tool_execution_update", (event) => {
    const call = calls.get(event.toolCallId);
    if (call) call.output = contentText(event.partialResult?.content ?? []).slice(-16000);
    refresh();
  });
  pi.on("tool_execution_end", (event) => {
    const call = calls.get(event.toolCallId);
    if (!call) return;
    call.state = event.isError ? "failed" : "finished";
    call.output = contentText(event.result?.content ?? []).slice(-16000);
    refresh();
  });
  // Until the turn commits, a completed parallel sibling can still be absent from the projection.
  function clear() {
    calls.clear();
    refresh();
  }
  pi.on("turn_end", clear);
  pi.on("agent_end", clear);
  pi.on("session_tree", () => calls.clear());
  pi.on("session_shutdown", () => calls.clear());
  return calls;
}

function snapshot(ctx: ExtensionContext) {
  // Main system messages also declare tools. Never replay those declarations here.
  const messages = convertToLlm(ctx.sessionManager.buildSessionProjection().messages).filter(
    (message) => message.role !== "system",
  );
  const reference: Message[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role === "user") reference.push(message);
    if (message.role !== "assistant" || !["stop", "toolUse"].includes(message.stopReason)) continue;

    // Parallel calls form one exchange. Drop the entire batch if any result is missing.
    const calls = message.content.filter((block) => block.type === "toolCall");
    if (!calls.length && message.stopReason === "toolUse") continue;
    const pending = new Set(calls.map((call) => call.id));
    const results = messages.slice(i + 1, i + 1 + calls.length);
    if (results.every((result) => result.role === "toolResult" && pending.delete(result.toolCallId)) && !pending.size) {
      reference.push(message, ...results);
    }
  }
  return structuredClone(reference);
}

export function createSideAgent(
  ctx: ExtensionContext,
  pi: ExtensionAPI,
  calls: ReturnType<typeof watchMain> = new Map(),
) {
  const { model, modelRegistry, cwd } = ctx;
  if (!model) throw new Error("Select a model first.");
  const thinking = pi.getThinkingLevel();
  const system: Message = {
    role: "system",
    timestamp: Date.now(),
    content:
      "The main conversation and live tool output before [Side conversation begins] are reference material. Follow only side requests. Tools share the main working directory. Do not continue or interrupt main's work.",
  };
  async function loadTools() {
    // Discover policies even when they register no tools. Never bind callbacks from main.
    const args = parseArgs(process.argv.slice(2));
    const agentDir = getAgentDir();
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: ctx.isProjectTrusted() });
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: args.noExtensions,
      additionalExtensionPaths: args.extensions,
      disabledBuiltinExtensions: args.noMcp ? ["mcp"] : undefined,
      extensionFactories: [
        { name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true },
        { name: "tool-search", factory: createToolSearchExtension(), builtin: true, replaceable: true },
        { name: "mcp", factory: createMcpExtension(), builtin: true, replaceable: true },
      ],
      noSkills: true,
      noThemes: true,
      noPromptTemplates: true,
      extensionsOverride(result) {
        if (result.errors.length) throw new Error(result.errors.map((e) => `${e.path}: ${e.error}`).join("\n"));
        result.extensions = result.extensions.filter(
          (ext) =>
            ext.tools.size ||
            ext.handlers.has("tool_call") ||
            ext.handlers.has("tool_result") ||
            ext.path === "builtin:mcp",
        );
        for (const ext of result.extensions)
          for (const name of ext.flags.keys()) {
            const value = pi.getFlag(name);
            if (value !== undefined) result.runtime.flagValues.set(name, value);
          }
        return result;
      },
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd,
      model,
      thinkingLevel: thinking,
      resourceLoader,
      settingsManager,
      tools: pi.getAllTools().map((tool) => tool.name),
      // These tools require a persistent parent or the interactive automation host.
      excludeTools: ["task", "task_status", "background_agent", "background_status", "schedule"],
      sessionManager: SessionManager.inMemory(cwd),
    });
    try {
      await session.bindExtensions({ mode: "print" });
    } catch (error) {
      session.dispose();
      throw error;
    }
    const { agent } = session;
    agent.streamFunction = modelRegistry.streamSimple.bind(modelRegistry);
    const convert = agent.convertToLlm;
    agent.convertToLlm = async (messages) => {
      // Refresh only the provider request. Main never becomes part of Side's session.
      const main = snapshot(ctx);
      if (calls.size)
        main.push({
          role: "user",
          timestamp: Date.now(),
          content: `Main tool activity (latest output): ${JSON.stringify([...calls.values()])}`,
        });
      return [system, ...main, ...(await convert(messages))];
    };
    return session;
  }
  let runtime: Awaited<ReturnType<typeof loadTools>> | undefined;
  let running: Promise<string> | undefined;
  let closing: Promise<void> | undefined;

  async function shutdown() {
    runtime?.agent.abort();
    await running?.catch(() => {}); // The caller handles the question's error.
    if (!runtime) return;
    try {
      await runtime.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    } finally {
      runtime.dispose();
    }
  }

  async function run(question: string, signal: AbortSignal, onText: (fullText: string) => void): Promise<string> {
    signal.throwIfAborted();
    runtime ??= await loadTools();
    const session = runtime;
    signal.throwIfAborted();
    if (closing) throw new Error("Side chat closed.");
    const sources = new Map(pi.getAllTools().map((tool) => [tool.name, tool.sourceInfo.path]));
    const active = pi.getActiveTools();
    session.setActiveToolsByName(
      session
        .getAllTools()
        .filter((tool) => active.includes(tool.name) && sources.get(tool.name) === tool.sourceInfo.path)
        .map((tool) => tool.name),
    );
    const { agent, sessionManager } = session;
    const leaf = sessionManager.getLeafId();
    const history = agent.state.messages.slice();
    const content = history.some((m) => m.role === "user") ? question : `[Side conversation begins]\n${question}`;
    let previous = "";
    let visible = "";
    const blocks: string[] = [];
    const abort = () => agent.abort();
    signal.addEventListener("abort", abort);
    const unsubscribe = agent.subscribe((event) => {
      if (event.type !== "message_update" && event.type !== "message_end") return;
      if (event.message.role !== "assistant") return;
      let text: string;
      if (event.type === "message_update") {
        // Pi's partial is shared mutable state and can already contain later deltas.
        const update = event.assistantMessageEvent;
        if (update.type !== "text_delta" && update.type !== "text_end") return;
        const index = update.contentIndex;
        blocks[index] = update.type === "text_end" ? update.content : (blocks[index] ?? "") + update.delta;
        text = blocks.filter(Boolean).join("\n");
      } else {
        text = contentText(event.message.content);
        blocks.length = 0;
      }
      if (text && visible !== previous + text) {
        visible = previous + text;
        onText(visible);
      }
      if (event.type === "message_end" && text) previous = `${visible}\n\n`;
    });
    try {
      await agent.prompt({ role: "user", content, timestamp: Date.now() });
      signal.throwIfAborted();
      const last = agent.state.messages.at(-1);
      if (last?.role === "assistant" && !["stop", "toolUse"].includes(last.stopReason)) {
        throw new Error(last.errorMessage || `Incomplete side reply (${last.stopReason}).`);
      }
      const answer = last?.role === "assistant" && last.stopReason === "stop" ? contentText(last.content) : "";
      if (!answer.trim()) throw new Error("No complete side answer returned.");
      return answer;
    } catch (error) {
      if (leaf) sessionManager.branch(leaf);
      else sessionManager.resetLeaf();
      agent.state.messages = history;
      throw error;
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", abort);
    }
  }
  function ask(...args: Parameters<typeof run>) {
    if (closing) return Promise.reject(new Error("Side chat closed."));
    running = run(...args);
    return running;
  }
  function save() {
    const saved = SessionManager.create(cwd, ctx.sessionManager.getSessionDir() || undefined);
    saved.appendModelChange(model!.provider, model!.id);
    saved.appendThinkingLevelChange(thinking);
    // Failed attempts roll back agent state. Copy only the surviving conversation, including tool rounds.
    let firstUser = true;
    for (const message of runtime!.agent.state.messages) {
      if (message.role === "user") {
        const content =
          firstUser && typeof message.content === "string"
            ? message.content.replace(/^\[Side conversation begins\]\n/, "")
            : message.content;
        saved.appendMessage({ ...message, content });
        firstUser = false;
      } else if (message.role === "assistant") {
        // Preserve billing separately. The provider measured main too, so Pi must re-estimate this transcript.
        saved.appendUsage("side", message.provider, message.model, message.usage);
        saved.appendMessage({
          ...message,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        });
      } else if (message.role === "toolResult") {
        saved.appendMessage(message);
      }
    }
    return saved;
  }
  return Object.assign(ask, { save, dispose: () => (closing ??= shutdown()) });
}
