import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const description = "Queue signed Pi releases for the compatibility maintenance thread.";

export function releaseHandler(directory, secret) {
  const pending = new Map();
  return async (event, ctx) => {
    if (!secret || event.headers["x-github-event"] !== "release") return;
    const signature = event.headers["x-hub-signature-256"];
    if (!/^sha256=[0-9a-f]{64}$/.test(signature)) return;
    const digest = createHmac("sha256", secret).update(event.body).digest();
    if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), "hex"))) return;

    let data: {
      action?: unknown;
      repository?: { full_name?: unknown };
      release?: { draft?: unknown; prerelease?: unknown; tag_name?: unknown };
    };
    try {
      data = JSON.parse(new TextDecoder().decode(event.body));
    } catch {
      return;
    }
    const release = data?.release;
    if (
      data?.action !== "published" ||
      data.repository?.full_name !== "earendil-works/pi" ||
      release?.draft !== false ||
      release.prerelease !== false ||
      typeof release.tag_name !== "string"
    )
      return;
    const version = /^v((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))$/.exec(release.tag_name)?.[1];
    if (!version) return;

    const receipt = join(directory, version);
    if (existsSync(receipt) || existsSync(`${receipt}.done`)) return;
    if (pending.has(version)) return pending.get(version);
    ctx.signal.throwIfAborted();
    // Amp queues non-steering messages behind the current turn. Only acknowledge after enqueue.
    const queued = ctx.thread
      .appendUserMessage({
        type: "user-message",
        content: `Pi ${version} release. Skip if .amp/in/orb-backup/pi-releases/${version}.done exists. Handle releases serially here, even if several arrive together. Verify this exact stable version of @earendil-works/pi-coding-agent, pi-ai and pi-tui on npm against earendil-works/pi. Test the latest repository code with these exact dev pins and refreshed lockfile in an isolated local Git checkout (npm install --ignore-scripts, verify installed versions). Check schedule dependencies and the version-specific minimatch override. Run npm test, npm run check:web, npm run test:install against committed candidate files, and npm run test:live. Reproduce any incompatibility, apply focused fixes and regression tests in this workspace and rerun. Preserve newer pins on late deliveries. Report this version, coverage, unverified paths, patches and blockers in this thread. On success record the result in .amp/in/orb-backup/pi-releases/${version}.done. Leave blocked work open. Do not push, archive or start another thread.`,
      })
      .then(() => writeFileSync(receipt, event.id))
      .finally(() => pending.delete(version));
    pending.set(version, queued);
    return queued;
  };
}

export default async function (amp) {
  if (process.env.AMP_THREAD_ID !== "T-01a27fe4-c2a6-73c8-87a0-2af7190618fd") return;
  const root = amp.helpers.filePathFromURI(amp.system.workspaceRoot);
  const directory = join(root, ".amp/in/orb-backup/pi-releases");
  mkdirSync(directory, { recursive: true });
  const secret = process.env.PI_RELEASE_WEBHOOK_SECRET;
  const { url } = await amp.createWebhook({
    key: "pi-release",
    headers: ["x-github-event", "x-hub-signature-256"],
    handler: releaseHandler(directory, secret),
  });
  const path = join(root, ".env.pi-release-url");
  if (secret && !existsSync(path)) writeFileSync(path, url, { mode: 0o600, flag: "wx" });
}
