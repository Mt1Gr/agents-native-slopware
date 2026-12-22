import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const cli = createRequire(import.meta.url).resolve('@playwright/cli/playwright-cli.js');

// Packaged Pi's process.execPath launches Pi again, not a JavaScript interpreter.
let node;
async function nodePath() {
  if (node) return node;
  if (/^node(?:\.exe)?$/i.test(basename(process.execPath))) return process.execPath;
  try {
    const { stdout } = await execute('node', ['-p', 'JSON.stringify([process.execPath, process.versions.node])'], { timeout: 15000 });
    const [path, version] = JSON.parse(stdout);
    const [major, minor] = version.split('.').map(Number);
    if (major > 22 || major === 22 && minor >= 19) {
      node = path;
      return node;
    }
  } catch (cause) {
    throw new Error("Browser could not run node. Make sure Node 22.19+ is on Pi's PATH.", { cause });
  }
  throw new Error("Browser requires Node 22.19+ on Pi's PATH.");
}

export function playwright(cwd, sockets) {
  const env = { ...process.env, NO_UPDATE_NOTIFIER: '1', PWTEST_SOCKETS_DIR: sockets,
    PWTEST_CLI_GLOBAL_CONFIG: cwd,
    PWTEST_SERVER_REGISTRY: join(cwd, 'servers'),
    PWTEST_DAEMON_SESSION_DIR: join(cwd, 'registry') };
  for (const key of Object.keys(env)) {
    if (key.startsWith('PLAYWRIGHT_MCP_') || key.startsWith('OP_')) delete env[key];
  }
  const options = { cwd, env, maxBuffer: 8 * 1024 * 1024 };

  async function run(args, signal, secretsFile) {
    const json = !args.includes('--help') && !args.includes('--version') && !args.includes('--raw');
    const flags = json ? ['--json'] : [];
    try {
      const { stdout } = await execute(await nodePath(), [cli, '-s=agent', ...args, ...flags], {
        ...options, signal, env: secretsFile ? { ...env, PLAYWRIGHT_MCP_SECRETS_FILE: secretsFile } : env,
      });
      if (!stdout.trim()) return 'Done.';
      return json ? JSON.parse(stdout) : stdout.trim();
    } catch (error) {
      if (signal?.aborted) throw new Error('Interrupted. Check the page before repeating an action.');
      const message = error.stdout || error.stderr || error.message;
      if (/missing dependencies|error while loading shared libraries/i.test(message)) {
        throw new Error('Chromium needs system libraries. Ask an administrator to run playwright-cli install-browser chromium --with-deps.');
      }
      throw new Error(message.slice(0, 3000));
    }
  }

  async function setup({ progress, signal }) {
    const path = createRequire(cli)('playwright').chromium.executablePath();
    if (!existsSync(path)) {
      progress?.('Downloading Playwright Chromium for first use…');
      const install = execute(await nodePath(), [cli, 'install-browser', 'chromium', '--no-shell'], { ...options, signal });
      let component = 'Chromium';
      createInterface({ input: install.child.stdout }).on('line', line => {
        if (line.startsWith('Downloading FFmpeg')) component = 'FFmpeg';
        const size = line.match(/\d+% of [\d.]+ \w+/);
        if (size) progress?.(`Downloading ${component}: ${size[0]}`);
      });
      await install;
    }
    env.PLAYWRIGHT_MCP_EXECUTABLE_PATH = path;
  }

  async function guide(options, methods) {
    // The pinned CLI and its viewer share Playwright's server-side page ID.
    const { result } = await run(['run-code', 'page => page._guid'], options.signal);
    const child = spawn(await nodePath(), [fileURLToPath(new URL('./guide.mjs', import.meta.url)), JSON.parse(result)], {
      cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    const stopped = new Promise(resolve => child.once('close', () => {
      viewer.closed = true;
      options.observe({ discard: true, mode: '' });
      resolve();
    }));
    const viewer = {
      connected: false, url: undefined,
      revoke() {
        viewer.methods = undefined;
        options.observe({ discard: true });
        child.stdin.write('private\n');
      },
      async authorize(next, requested) {
        if (viewer.methods === requested) return;
        if (viewer.url) viewer.revoke();
        const choice = await next.consent(viewer.origin, requested);
        if (!choice) throw new Error('Guidance cancelled.');
        options = next;
        viewer.methods = requested;
        child.stdin.write(choice + '\n');
      },
      pause() { child.stdin.write('pause\n'); },
      async stop() {
        child.stdin.end();
        const timeout = setTimeout(() => child.kill(), 3000);
        await stopped;
        clearTimeout(timeout);
      },
    };
    child.stdin.on('error', () => child.kill());
    try {
      await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', () => reject(new Error('Cannot share this tab. Use preview for manual takeover.')));
        lines.on('line', async line => {
          const event = JSON.parse(line);
          if (event.origin) {
            viewer.origin = event.origin;
            try { await viewer.authorize(options, methods); }
            catch (error) { reject(error); }
          } else if (event.url) {
            viewer.url = event.url;
            resolve();
          } else {
            if (event.connected) clearTimeout(viewer.fallback);
            if ('connected' in event) viewer.connected = event.connected;
            options.observe(event);
          }
        });
      });
      options.signal?.throwIfAborted();
      return viewer;
    } catch (error) {
      await viewer.stop();
      throw error;
    }
  }

  async function preview(state) {
    const log = join(cwd, 'dashboard.log');
    if (state.url) {
      try {
        await fetch(state.url, { method: 'HEAD', signal: AbortSignal.timeout(1000) });
      } catch { delete state.url; }
    }
    const existing = !!state.url;
    if (!state.url) {
      const executable = await nodePath();
      const file = await open(log, 'w', 0o600);
      const child = spawn(executable, [cli, '-s=agent', 'show', '--host=127.0.0.1', '--port=0'], {
        cwd, env, detached: true, stdio: ['ignore', file.fd, file.fd], windowsHide: true,
      });
      child.unref();
      await file.close();
      for (let i = 0; i < 100; i++) {
        await sleep(100);
        const match = (await readFile(log, 'utf8')).match(/Listening on (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) { state.url = match[1]; break; }
        if (child.exitCode !== null) break;
      }
      if (!state.url) {
        await run(['show', '--kill']).catch(() => {});
        throw new Error(`Dashboard failed to start. See ${log}`);
      }
    }
    const port = new URL(state.url).port;
    const remote = env.SSH_CONNECTION || (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY);
    if (remote) return `Private dashboard: ${state.url}. Forward port ${port} privately (ssh -N -L ${port}:127.0.0.1:${port} user@host) before opening it locally.`;
    const opener = { darwin: 'open', win32: 'explorer.exe' }[process.platform] ?? 'xdg-open';
    if (!existing) await execute(opener, [state.url], { timeout: 5000 }).catch(() => {});
    return `Open ${state.url} in your browser.`;
  }
  return { run, setup, preview, guide };
}
