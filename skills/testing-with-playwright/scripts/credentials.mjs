import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const fallback = "Login required. Offer manual takeover with preview, or stop if unattended.";

export async function loadCredential(config, alias, origin, dir, state, options, launch) {
  if (!origin || config?.origin !== origin || !config.reference?.startsWith("op://")) {
    throw new Error("No approved 1Password reference for this exact origin. " + fallback);
  }
  if (
    !(await options.confirm?.(`Load 1Password credential ${alias} for ${origin} into this trusted browser session?`))
  ) {
    throw new Error("Credential not approved. " + fallback);
  }
  let value;
  try {
    const result = await promisify(execFile)("op", ["read", "--no-newline", config.reference], {
      timeout: 30000,
      signal: options.signal,
    });
    value = result.stdout;
  } catch {
    options.signal?.throwIfAborted();
    return `${await launch()}\n1Password unavailable. ${fallback}`;
  }
  const quote = ["'", "`"].find((q) => !value.includes(q));
  // Playwright redacts literal matches only after serializing snapshots to JSON.
  if (!value || !quote || JSON.stringify(value) !== `"${value}"`) {
    return `${await launch()}\nUnsupported credential format. ${fallback}`;
  }
  const key = "FIELD_" + randomUUID().replaceAll("-", "");
  const path = join(dir, key + ".env");
  state.credential = { alias, origin, key };
  try {
    await writeFile(path, `${key}=${quote}${value}${quote}\n`, { flag: "wx", mode: 0o600 });
    return await launch(path);
  } finally {
    await rm(path, { force: true });
  }
}

export async function fillCredential(pw, credential, target, options) {
  if (!credential) throw new Error(fallback);
  const { alias, key, origin } = credential;
  if (!/^e\d+$/.test(target)) throw new Error("Use a current snapshot reference for the login field.");
  async function check() {
    const result = await pw.run(["run-code", "page => new URL(page.url()).origin"], options.signal);
    if (JSON.parse(result.result) !== origin) throw new Error("Credential origin mismatch. " + fallback);
    const field = await pw.run(["eval", "el => el.ownerDocument.location.origin", target], options.signal);
    if (JSON.parse(field.result) !== origin) throw new Error("Credential field origin mismatch. " + fallback);
  }
  await check();
  if (!(await options.confirm?.(`Fill ${target} with ${alias} on ${origin}?`))) throw new Error("Fill not approved.");
  await check();
  try {
    await pw.run(["fill", target, key], options.signal);
  } catch {
    throw new Error("Could not confirm the credential fill. " + fallback);
  }
  return "Credential filled. Check the page before submitting.";
}
