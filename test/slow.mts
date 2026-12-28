import type { TestContext } from "node:test";

export function warnIfSlow(t: TestContext, seconds: number) {
  const timer = setTimeout(() => {
    console.warn(`Warning: ${t.name} is still running after ${seconds}s`);
  }, seconds * 1000).unref();
  t.after(() => clearTimeout(timer));
}
