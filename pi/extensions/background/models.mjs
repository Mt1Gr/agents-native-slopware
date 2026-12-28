import { resolve } from "node:path";
import { createModels, createProvider, lazyStream, ModelsError, normalizeContext } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

const providers = ["openai", "openai-codex"];
const unavailable = "Sign in with ChatGPT in this Pi profile. API keys cannot run background agents.";

export class SubscriptionRequired extends Error {
  constructor() {
    super(unavailable);
  }
}

export async function subscriptionModels(profile) {
  // No models.json, cached catalog, extension registrations or startup auth probes.
  const runtime = await ModelRuntime.create({
    authPath: resolve(profile, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const models = createModels();
  let suspend;

  async function checkAuth(provider, { signal } = {}) {
    if (!providers.includes(provider)) return;
    const entries = await runtime.listCredentials({ signal: signal ?? new AbortController().signal });
    if (entries.some((entry) => entry.providerId === provider && entry.type === "oauth")) {
      return { type: "oauth", source: "OAuth" };
    }
  }

  async function getAuth(target, { signal } = {}) {
    const provider = typeof target === "string" ? target : target.provider;
    if (!(await checkAuth(provider, { signal }))) return;
    // The file may have changed since listCredentials. Check the *resolved* credential
    // after Pi's locked refresh, then dispatch it directly without a second resolution.
    const result = await runtime.getAuth(provider, { signal }).catch((error) => {
      if (!(error instanceof ModelsError && error.code === "oauth")) throw error;
    });
    const key = result?.auth.apiKey;
    if (result?.source === "OAuth" && typeof key === "string" && key.trim() && !key.trim().startsWith("sk-")) {
      return result;
    }
  }

  function stream(method, model, context, options = {}) {
    return lazyStream(
      model,
      async () => {
        const builtin = runtime.getModel(model.provider, model.id);
        if (!builtin) throw new Error("Unknown background model");
        const auth = await getAuth(builtin, options);
        if (!auth) {
          await suspend?.(options.signal);
          throw new SubscriptionRequired();
        }
        // Durable owns retries. Avoid cached authenticated sockets and per-request auth overrides.
        const { apiKey, headers, transformHeaders, env, ...rest } = options;
        return runtime.getProvider(builtin.provider)[method](builtin, normalizeContext(context), {
          ...rest,
          apiKey: auth.auth.apiKey,
          transport: "sse",
          maxRetries: 0,
          async onResponse(response, model) {
            if (response.status === 401) await suspend?.(options.signal);
            return options.onResponse?.(response, model);
          },
        });
      },
      undefined,
      options.signal,
    );
  }

  const streamSimple = (...args) => stream("streamSimple", ...args);
  const streamFull = (...args) => stream("stream", ...args);
  for (const id of providers) {
    const provider = runtime.getProvider(id);
    if (!provider?.auth.oauth?.isSubscription) throw new Error(`Missing built-in subscription provider: ${id}`);
    models.setProvider(
      createProvider({
        id,
        name: provider.name,
        baseUrl: provider.baseUrl,
        auth: { oauth: provider.auth.oauth },
        models: provider.getModels().map((model) => ({ ...model })),
        api: { stream: streamFull, streamSimple },
      }),
    );
  }

  async function getAvailable(provider, options) {
    const available = [];
    for (const id of provider ? [provider] : providers) {
      if (await getAuth(id, options)) available.push(...models.getModels(id));
    }
    return available;
  }

  // Expose only the read-only catalog; never let a caller register a replacement provider.
  return {
    onAuthLoss(callback) {
      suspend = callback;
    },
    getProviders: () => models.getProviders(),
    getProvider: (id) => models.getProvider(id),
    getModels: (id) => models.getModels(id),
    getModel: (id, model) => models.getModel(id, model),
    getModelsOfType: (...args) => models.getModelsOfType(...args),
    getModelOfType: (...args) => models.getModelOfType(...args),
    getAllModels: (id) => models.getAllModels(id),
    refresh: (options) => models.refresh(options),
    async login() {
      throw new Error("Sign in from Pi");
    },
    async logout() {
      throw new Error("Sign out from Pi");
    },
    streamDeferred: (...args) => models.streamDeferred(...args),
    fetchDeferred: (...args) => models.fetchDeferred(...args),
    cancelDeferred: (...args) => models.cancelDeferred(...args),
    classify: (...args) => models.classify(...args),
    generateImages: (...args) => models.generateImages(...args),
    checkAuth,
    getAuth,
    getAvailable,
    getAllAvailable: getAvailable,
    getAvailableOfType: async (type, ...args) => (type === "chat" ? getAvailable(...args) : []),
    stream: streamFull,
    streamSimple,
    complete: (...args) => streamFull(...args).result(),
    completeSimple: (...args) => streamSimple(...args).result(),
    settleCredentialWrites: () => runtime.settleCredentialWrites(),
  };
}

export async function choices(profile) {
  const models = await subscriptionModels(profile);
  // Listing choices is offline; only execution resolves and refreshes credentials.
  const available = new Set();
  for (const provider of providers) if (await models.checkAuth(provider)) available.add(provider);
  return models
    .getModels()
    .map(({ provider, id: model }) =>
      available.has(provider) ? { provider, model } : { provider, model, reason: unavailable },
    );
}
