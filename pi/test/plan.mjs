import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { lanesFor, select } from "./selection.mjs";

const { GITHUB_EVENT_NAME, GITHUB_SHA, BEFORE, PR_BASE, PR_HEAD, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
let range;
if (GITHUB_EVENT_NAME === "push" && BEFORE && GITHUB_SHA) range = `${BEFORE}..${GITHUB_SHA}`;
if (GITHUB_EVENT_NAME === "pull_request" && PR_BASE && PR_HEAD) range = `${PR_BASE}...${PR_HEAD}`;

// Treat renames as deletion + addition so both owners get coverage.
const diff =
  range && spawnSync("git", ["diff", "--no-renames", "--name-only", "-z", range, "--"], { encoding: "utf8" });
const paths = diff?.status === 0 ? diff.stdout.split("\0").filter(Boolean) : undefined;
const { files, web, reason } = select(paths);
const lanes = lanesFor(files);
for (const [key, value] of Object.entries({ web, lanes })) {
  appendFileSync(GITHUB_OUTPUT, `${key}=${JSON.stringify(value)}\n`);
}
appendFileSync(
  GITHUB_STEP_SUMMARY,
  [
    "### CI selection",
    reason,
    "",
    `- Web checks: ${web ? "yes" : "no"}`,
    ...lanes.map((lane) => `- ${lane.name}: ${lane.files.join(", ")}`),
    "",
  ].join("\n"),
);
