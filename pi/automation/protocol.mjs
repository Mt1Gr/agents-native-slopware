import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

export const version = 1;
export const unit = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user/pi-schedule.service");
export const runtime = join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.()}`, "pi-schedule");
export const socketPath = join(runtime, "scheduler.sock");
export const state = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "pi-schedule");
const limit = 1024 * 1024;

export function text(value, max) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= max &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject protocol controls except tabs and newlines.
    !/[\x00-\x08\x0b-\x1f\x7f]/.test(value)
  );
}

export function send(socket, message) {
  const line = JSON.stringify({ ...message, version }) + "\n";
  if (Buffer.byteLength(line) > limit || socket.writableLength > limit * 2) return socket.destroy();
  socket.write(line);
}

export function receive(socket, handle) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (Buffer.byteLength(line) > limit) return socket.destroy();
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return socket.destroy();
      }
      if (message?.version !== version) return socket.destroy();
      handle(message);
    }
    if (Buffer.byteLength(buffer) > limit) socket.destroy();
  });
}

export function client(path, changed, closed) {
  const socket = connect(path);
  const requests = new Map();
  let serial = 0;
  let reason = "Automation disconnected. Check the assignment or reminder before trying again.";
  socket.on("error", (error) => {
    reason = error.message;
  });
  socket.on("close", () => {
    for (const { reject, timer } of requests.values()) {
      clearTimeout(timer);
      reject(new Error(reason));
    }
    requests.clear();
    closed();
  });
  receive(socket, (message) => {
    if (message.changed) return changed(message.enabled);
    const pending = requests.get(message.id);
    if (!pending) return;
    requests.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error));
    else pending.resolve(message.result);
  });
  return {
    close: () => socket.destroy(),
    request(op, data = {}) {
      return new Promise((resolve, reject) => {
        if (socket.destroyed) return reject(new Error(reason));
        const id = ++serial;
        const timer = setTimeout(
          () => socket.destroy(new Error("Automation timed out. Check the assignment or reminder.")),
          10000,
        );
        requests.set(id, { resolve, reject, timer });
        send(socket, { ...data, id, op });
      });
    },
  };
}
