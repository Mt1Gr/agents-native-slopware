import { execFileSync, spawn } from "node:child_process";

// npm --workspaces runs packages in series. Keep its workspace discovery, but
// start independent suites together and wait for all of them even on failure.
const npm = process.env.npm_execpath;
const scripts = JSON.parse(execFileSync("node", [npm, "pkg", "get", "scripts.test", "--workspaces"]));
for (const [workspace, script] of Object.entries(scripts)) {
  if (typeof script !== "string") continue;
  const child = spawn("node", [npm, "test", "--workspace", workspace], { stdio: "inherit" });
  child.on("exit", (code) => {
    if (code !== 0) process.exitCode = 1;
  });
}
