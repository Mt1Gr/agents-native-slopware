import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { opendir } from "node:fs/promises";
import { dirname, isAbsolute, join, sep } from "node:path";
import { defineTool } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

const limit = 32 * 1024;
const truncated = "\n[truncated]";
const env = { PATH: process.env.PATH, LANG: "C.UTF-8", GIT_TERMINAL_PROMPT: "0" };

function git(cwd, args, preview = false) {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    cwd,
    env,
    timeout: 30000,
    killSignal: "SIGKILL",
    maxBuffer: limit,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (preview && result.error?.code === "ENOBUFS") return result.stdout.subarray(0, limit).toString() + truncated;
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.toString().trim() || "Git failed");
  return result.stdout.toString().trimEnd();
}

// The ownership receipt lives in Git's per-worktree admin directory, outside editable files.
function receipt({ tree, cwd, id, base }, create = false) {
  if (
    !base ||
    !cwd ||
    cwd === tree ||
    realpathSync(cwd) !== cwd ||
    git(cwd, ["rev-parse", "--show-toplevel"]) !== cwd ||
    !lstatSync(join(cwd, ".git")).isFile()
  ) {
    throw new Error("Not a managed agent workspace");
  }
  const admin = git(cwd, ["rev-parse", "--absolute-git-dir"]);
  const common = git(tree, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (
    dirname(admin) !== join(common, "worktrees") ||
    readFileSync(join(admin, "gitdir"), "utf8").trimEnd() !== join(cwd, ".git")
  ) {
    throw new Error("Workspace does not belong to this repository");
  }
  const file = join(admin, "pi-agent.json");
  const identity = JSON.stringify({ id, tree, cwd, base });
  if (create) writeFileSync(file, identity, { flag: "wx", mode: 0o600 });
  else if (readFileSync(file, "utf8") !== identity) throw new Error("Wrong agent workspace");
}

export function prepareWorkspace(job, dir) {
  const { tree, id, base } = job;
  const root = realpathSync(tree);
  if (root.split(sep).some(forbidden)) throw new Error("Cannot use Git metadata as a workspace");
  if (!lstatSync(root).isDirectory()) throw new Error("Project directory missing");
  if (!base) {
    if (job.cwd && job.cwd !== root) throw new Error("Project path changed");
    return root;
  }
  if (
    !/^[a-f0-9-]+$/i.test(id) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
    git(root, ["rev-parse", "--show-toplevel"]) !== root
  )
    throw new Error("Invalid agent, base or repository");
  if (!job.cwd) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cwd = join(realpathSync(dir), id);
  if (job.cwd && job.cwd !== cwd) throw new Error("Workspace path changed");
  const existing = lstatSync(cwd, { throwIfNoEntry: false });
  if (!existing && job.cwd) throw new Error("Previous workspace is missing");
  if (!existing) git(root, ["worktree", "add", "--detach", cwd, base]);
  receipt({ ...job, cwd }, !existing);
  return cwd;
}

const status = ["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"];

export function diff(job) {
  if (!job.base) return "";
  receipt(job);
  const files = git(job.cwd, status, true);
  const changes = git(job.cwd, ["diff", "--no-ext-diff", "--no-textconv", job.base, "--"], true);
  return bounded([files, changes].filter(Boolean).join("\n"));
}

export function cleanup(job) {
  receipt(job);
  if (git(job.cwd, [...status, "--ignored"], true)) throw new Error("Preserve workspace changes before cleanup");
  const head = git(job.cwd, ["rev-parse", "HEAD"]);
  if (
    head !== job.base &&
    !git(job.cwd, ["for-each-ref", "--count=1", "--contains", head, "refs/heads", "refs/tags", "refs/remotes"])
  ) {
    throw new Error("Preserve workspace commits on a branch before cleanup");
  }
  git(job.tree, ["worktree", "remove", job.cwd]);
}

function bounded(text) {
  return text.length > limit ? text.slice(0, limit) + truncated : text;
}

function forbidden(name) {
  return name === ".." || name.toLowerCase() === ".git";
}

function scoped(cwd, path, create = false) {
  if (!path || isAbsolute(path) || realpathSync(cwd) !== cwd) throw new Error("Expected a workspace-relative path");
  let file = cwd;
  for (const part of path.split(sep)) {
    if (forbidden(part)) throw new Error("Forbidden workspace path");
    file = join(file, part);
    const stat = lstatSync(file, { throwIfNoEntry: !create });
    if (stat && !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))
      throw new Error("Links and special files are forbidden");
  }
  return file;
}

function read(file, editing = false) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc((editing ? 1024 * 1024 : limit) + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytes = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytes) break;
      length += bytes;
    }
    if (editing && length === buffer.length) throw new Error("File too large to edit");
    return new TextDecoder("utf-8", { fatal: editing, ignoreBOM: true }).decode(buffer.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

async function search(cwd, query, signal) {
  let output = "";
  let remaining = 5000;
  const dirs = [cwd];
  while (dirs.length) {
    const dir = dirs.pop();
    if (realpathSync(dir) !== dir) throw new Error("Workspace path changed");
    for await (const entry of await opendir(dir)) {
      signal?.throwIfAborted();
      if (--remaining < 0) return output + truncated;
      if (forbidden(entry.name) || entry.name === "node_modules") continue;
      const file = join(dir, entry.name);
      if (entry.isDirectory()) dirs.push(file);
      if (!entry.isFile() || lstatSync(file).nlink !== 1) continue;
      if (realpathSync(file) !== file) throw new Error("Workspace path changed");
      const text = read(file);
      if (text.includes("\0")) continue;
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].includes(query)) continue;
        output += `${file.slice(cwd.length + 1)}:${i + 1}:${lines[i]}\n`;
        if (output.length > limit) return bounded(output);
      }
    }
  }
  return output || "No matches";
}

// Approved shell commands are trusted host code, not sandboxed file operations.
function run(cwd, command, signal) {
  return new Promise((resolve, reject) => {
    if (realpathSync(cwd) !== cwd) throw new Error("Workspace path changed");
    const child = spawn("bash", ["--noprofile", "--norc", "-c", command], {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let stopped;
    function stop() {
      stopped = signal?.aborted ? "Cancelled" : "Command timed out";
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
    const timer = setTimeout(stop, 60000);
    signal?.addEventListener("abort", stop, { once: true });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (chunk) => {
        if (output.length <= limit) output += chunk.slice(0, limit + 1 - output.length);
      });
    }
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (stopped || code !== 0) reject(new Error(`${stopped || `Exit ${code}`}\n${bounded(output)}`));
      else resolve(bounded(output) || "Exit 0");
    });
  });
}

export function workspaceTools(job, { begin, end, approve }) {
  const { cwd } = job;
  function tool(name, description, fields, fn) {
    return defineTool({
      name,
      description,
      parameters: obj(fields),
      executionMode: "sequential",
      async execute(args, _api, context) {
        const signal = context?.abortSignal;
        signal?.throwIfAborted();
        const text = await fn(args, signal);
        return { output: [{ type: "text", text: bounded(text) }] };
      },
    });
  }
  async function effect(description, signal, fn) {
    signal?.throwIfAborted();
    const id = await begin(description);
    try {
      signal?.throwIfAborted();
      return await fn();
    } finally {
      await end(id);
    }
  }
  const tools = [
    tool("read", "Read a workspace-relative text file (first 32 KiB).", { path: str() }, ({ path }) =>
      read(scoped(cwd, path)),
    ),
    tool(
      "search",
      "Find literal text in the first 32 KiB of workspace files. Empty query lists lines.",
      { query: str() },
      ({ query }, signal) => search(cwd, query, signal),
    ),
  ];
  if (!job.base) return tools;
  function save(file, content) {
    writeFileSync(file, content, {
      flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    });
    return "Saved";
  }
  tools.push(
    tool(
      "write",
      "Create or overwrite a workspace-relative file.",
      { path: str(), content: str() },
      ({ path, content }, signal) =>
        effect(`write ${path}`, signal, () => {
          const file = scoped(cwd, path, true);
          mkdirSync(dirname(file), { recursive: true });
          return save(file, content);
        }),
    ),
    tool(
      "edit",
      "Replace one unique exact match in a workspace-relative file.",
      { path: str(), oldText: str(), newText: str() },
      ({ path, oldText, newText }, signal) =>
        effect(`edit ${path}`, signal, () => {
          const file = scoped(cwd, path);
          const text = read(file, true);
          if (!oldText || !text.includes(oldText) || text.indexOf(oldText) !== text.lastIndexOf(oldText))
            throw new Error("Expected one match");
          return save(
            file,
            text.replace(oldText, () => newText),
          );
        }),
    ),
    tool(
      "bash",
      "Run a trusted shell command in the workspace. Unlisted commands need approval.",
      { command: str() },
      async ({ command }, signal) => {
        if (!command.trim() || command.includes("\0") || command.length > 4096) throw new Error("Invalid command");
        if (!job.commands.includes(command) && (await approve(command, signal)) !== true)
          throw new Error("Command not approved");
        return effect(command, signal, () => run(cwd, command, signal));
      },
    ),
  );
  return tools;
}
