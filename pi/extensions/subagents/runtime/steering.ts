import { randomUUID } from "node:crypto";
import { readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { read, save } from "./store.ts";

// Private, per-run mailbox for human steering. The bridge and timeout race
// to unlink the request: only the winner can deliver or cancel the message.
function claim(dir: string, key: string) {
  try {
    unlinkSync(join(dir, key + ".json"));
    return true;
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "ENOENT")) throw e;
    return false;
  }
}

export async function steer(dir: string, message: string) {
  const id = randomUUID();
  const key = `steer-${id}` as const;
  const receipt = `receipt-${id}` as const;
  const expires = Date.now() + 5000;
  if (read(dir, "result")) throw Error("Task ended. Wait for the saved view to resume.");
  save(dir, key, { message, expires });
  for (;;) {
    const ack = read(dir, receipt);
    if (ack) {
      claim(dir, receipt);
      if (ack.error) throw Error(ack.error);
      return;
    }
    if (Date.now() >= expires || read(dir, "result")) {
      if (claim(dir, key)) throw Error("Not sent: child ended or is not responding.");
      // The child claimed the message just before the deadline.
      await sleep(100);
      if (!read(dir, receipt)) throw Error("Delivery unknown. Check the session before retrying.");
    }
    await sleep(50);
  }
}

export function receiveSteering(dir: string, send: (message: string) => void) {
  for (const file of readdirSync(dir)) {
    const id = /^steer-([a-f0-9-]{36})\.json$/.exec(file)?.[1];
    if (!id) continue;
    const key = `steer-${id}` as const;
    const request = read(dir, key);
    if (!request || !claim(dir, key)) continue;
    let error: string | undefined;
    try {
      if (Date.now() >= request.expires) throw Error("Not sent: message expired.");
      send(request.message);
    } catch (e) {
      error = String(e);
    }
    save(dir, `receipt-${id}`, { error });
  }
}
