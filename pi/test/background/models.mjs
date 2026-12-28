import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { withClientIdentity } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { choices, subscriptionModels } from "../../extensions/background/models.mjs";

const context = { messages: [{ role: "user", content: "test", timestamp: 1 }] };
const oauth = { type: "oauth", access: "synthetic", refresh: "old", expires: Date.now() + 3600000, clientId: "test" };
const apiKey = { type: "api_key", key: "stored-key" };

async function fixture(t, status = 400) {
  const profile = await mkdtemp(join(tmpdir(), "background-auth-"));
  const file = join(profile, "auth.json");
  const env = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "environment-key";
  t.after(async () => {
    if (env === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = env;
    await rm(profile, { recursive: true, force: true });
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push([String(url), new Headers(options.headers).get("authorization")]);
    if (String(url) === "https://auth.openai.com/api/accounts/oauth/token") {
      return Response.json({
        access_token: "rotated",
        refresh_token: "new",
        expires_in: 7200,
        scope: "chatgpt.tokens.use.direct",
      });
    }
    return Response.json({ error: { message: "intercepted" } }, { status });
  });
  async function replace(data) {
    await writeFile(`${file}.next`, JSON.stringify(data));
    await rename(`${file}.next`, file);
  }
  return { profile, file, replace, requests };
}

test("choices use offline built-ins and stored subscription metadata, not keys or custom models", async (t) => {
  const { profile, replace, requests } = await fixture(t);
  await replace({ openai: apiKey, "openai-codex": { ...oauth, expires: 0 } });
  const rows = await choices(profile);
  assert.deepEqual(new Set(rows.map((row) => row.provider)), new Set(["openai", "openai-codex"]));
  for (const row of rows) {
    assert.ok(row.model);
    assert.equal(Boolean(row.reason), row.provider === "openai");
  }
  await replace({});
  assert.ok((await choices(profile)).every((row) => row.reason));
  assert.deepEqual(requests, []);
});

test("both subscription providers report HTTP 401 even without auth text in the body", async (t) => {
  const { profile, replace, requests } = await fixture(t, 401);
  const claims = btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test" } }));
  await replace({ openai: oauth, "openai-codex": { ...oauth, access: `test.${claims}.test` } });
  const models = await subscriptionModels(profile);
  const losses = [];
  models.onAuthLoss((signal) => losses.push(signal));
  for (const provider of ["openai", "openai-codex"]) {
    const { signal } = new AbortController();
    await models.completeSimple(models.getModels(provider)[0], context, { signal });
    assert.deepEqual(losses.splice(0), [signal]);
  }
  assert.equal(requests.length, 2);
});

test("Durable generation, compaction and retries resolve fresh OAuth only at built-in endpoints", async (t) => {
  const { profile, replace, requests } = await fixture(t);
  const claims = btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test" } }));
  const codex = { ...oauth, access: `test.${claims}.test` };
  await replace({ openai: oauth, "openai-codex": codex });
  const baseUrl = "https://custom.invalid/v1";
  await writeFile(
    join(profile, "models.json"),
    JSON.stringify({ providers: { openai: { baseUrl, apiKey: "custom" } } }),
  );
  const models = withClientIdentity(await subscriptionModels(profile), {});
  assert.equal(models.getModels("anthropic").length, 0);
  const model = { ...models.getModels("openai")[0], baseUrl };
  const options = {
    apiKey: "override",
    headers: { Authorization: "override" },
    transformHeaders: () => ({ Authorization: "override" }),
  };
  await models.streamSimple(model, context, options).result();
  await models.completeSimple(models.getModels("openai-codex")[0], context, options);
  assert.deepEqual(requests, [
    ["https://api.openai.com/v1/responses", "Bearer synthetic"],
    ["https://chatgpt.com/backend-api/codex/responses", `Bearer ${codex.access}`],
  ]);
  for (const data of [{ openai: apiKey }, {}, { openai: { ...oauth, access: "sk-fake" } }]) {
    await replace(data);
    for (const response of [
      await models.completeSimple(model, context, options),
      await models.streamSimple(model, context, options).result(),
      await models.complete(model, context, options),
    ]) {
      assert.equal(response.stopReason, "error");
      assert.match(response.errorMessage, /Sign in/);
    }
  }
  assert.equal(requests.length, 2);
});

test("replacing OAuth after the metadata check cannot dispatch the replacement key", async (t) => {
  const { profile, replace, requests } = await fixture(t);
  await replace({ openai: oauth });
  const models = await subscriptionModels(profile);
  const list = ModelRuntime.prototype.listCredentials;
  t.mock.method(ModelRuntime.prototype, "listCredentials", async function (options) {
    const entries = await list.call(this, options);
    await replace({ openai: apiKey });
    return entries;
  });
  const result = await models.completeSimple(models.getModels("openai")[0], context);
  assert.match(result.errorMessage, /Sign in/);
  assert.deepEqual(requests, []);
});

test("concurrent runtimes share Pi's locked refresh and persist rotation in the selected profile", async (t) => {
  const { profile, file, replace, requests } = await fixture(t);
  await replace({ openai: { ...oauth, expires: 0 }, other: apiKey });
  const runtimes = await Promise.all([subscriptionModels(profile), subscriptionModels(profile)]);
  await Promise.all(
    runtimes.map(async (models) => {
      await models.completeSimple(models.getModels("openai")[0], context);
      await models.settleCredentialWrites();
    }),
  );
  assert.equal(requests.length, 3);
  assert.deepEqual(
    requests.slice(1).map(([, auth]) => auth),
    ["Bearer rotated", "Bearer rotated"],
  );
  const stored = JSON.parse(await readFile(file, "utf8"));
  assert.equal(stored.openai.refresh, "new");
  assert.deepEqual(stored.other, apiKey);
});
