import type { checkout } from "./checkout.ts";

export type Status = {
  phase: "idle" | "checking" | "checked" | "available" | "updating" | "updated" | "retry";
  target: string;
};
const idle: Status = { phase: "idle", target: "" };
const hour = 3600000;

// One clock and one operation across all owner pages. Only a click can run an install.
export function updates(repo: ReturnType<typeof checkout>) {
  let status = idle;
  let due = Date.now() + 15000;
  let retrying = false;
  let checking: Promise<void> | undefined;
  const listeners = new Set<(value: Status) => void>();
  function publish(value: Status) {
    status = value;
    for (const notify of listeners) notify(value);
  }
  function success(phase: "checked" | "updated") {
    const result = { phase, target: "" };
    publish(result);
    setTimeout(() => {
      if (status === result) publish(idle);
    }, 1400);
  }
  function refresh(manual = false) {
    if (status.phase === "updating" || (!manual && Date.now() < due)) return;
    // Join an in-flight background check rather than issuing another fetch.
    if (manual && !status.target) publish({ phase: "checking", target: "" });
    checking ??= poll().finally(() => {
      checking = undefined;
    });
    return checking;
  }
  async function poll() {
    try {
      const { target, previous } = await repo.check(true);
      const pending = previous || (status.target === target && status.phase === "retry");
      if (target) publish({ target, phase: pending ? "retry" : "available" });
      else if (status.phase === "checking") success("checked");
      else publish(idle);
      retrying = false;
    } catch {
      if (status.phase === "checking") publish({ phase: "retry", target: "" });
      retrying = !retrying;
    } finally {
      due = Date.now() + (retrying ? 120000 : hour);
    }
  }
  async function apply(target: string, install: (previous: string, retry: boolean) => Promise<void>) {
    if (checking) await checking;
    if (status.phase === "updating" || !target || target !== status.target) return;
    publish({ target, phase: "updating" });
    try {
      if (!(await repo.apply(target, install))) {
        due = 0;
        publish({ target, phase: "retry" });
        await refresh();
        return;
      }
      success("updated");
    } catch {
      publish({ target, phase: "retry" });
    }
  }
  return {
    refresh,
    apply,
    listeners,
    get status() {
      return status;
    },
    get delay() {
      return Math.max(1000, due - Date.now());
    },
  };
}
