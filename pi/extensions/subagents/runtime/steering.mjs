import { readdirSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { read, save } from "./store.mjs";

// Private, per-run mailbox for human steering. The bridge and timeout race
// to unlink the request: only the winner can deliver or cancel the message.
function claim(dir, key) {
  try { unlinkSync(join(dir, key + ".json")); return true; }
  catch (e) { if (e.code !== "ENOENT") throw e; return false; }
}

export async function steer(dir, message) {
  const id = randomUUID();
  const key = "steer-" + id;
  const receipt = "receipt-" + id;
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

export function receiveSteering(dir, send) {
  for (const file of readdirSync(dir)) {
    if (!/^steer-[a-f0-9-]{36}\.json$/.test(file)) continue;
    const key = file.slice(0, -5);
    const request = read(dir, key);
    if (!request || !claim(dir, key)) continue;
    let error;
    try {
      if (Date.now() >= request.expires) throw Error("Not sent: message expired.");
      send(request.message);
    } catch (e) { error = String(e); }
    save(dir, "receipt-" + key.slice(6), { error });
  }
}
