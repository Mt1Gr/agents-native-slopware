import { createInterface } from "node:readline/promises";
import { createSession } from "./runtime.mjs";

const [id, ...args] = process.argv.slice(2);
if (!args.length) {
  console.log(
    "Usage: node browser.mjs SESSION COMMAND [ARGS...]\nPass --help after SESSION for Playwright commands. See SKILL.md for profiles and preview.",
  );
} else {
  try {
    const session = createSession(id);
    console.log(
      await session.run(args, {
        progress: console.error,
        async confirm(message) {
          if (!process.stdin.isTTY) return false;
          const prompt = createInterface({ input: process.stdin, output: process.stderr });
          try {
            return (await prompt.question(`${message} [y/N] `)).toLowerCase() === "y";
          } finally {
            prompt.close();
          }
        },
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
