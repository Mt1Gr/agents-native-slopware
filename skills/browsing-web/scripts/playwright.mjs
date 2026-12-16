import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const cli = createRequire(import.meta.url).resolve('@playwright/cli/playwright-cli.js');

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
      const { stdout } = await execute(process.execPath, [cli, '-s=agent', ...args, ...flags], {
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
      await execute(process.execPath, [cli, 'install-browser', 'chromium', '--no-shell'], { ...options, signal });
    }
    env.PLAYWRIGHT_MCP_EXECUTABLE_PATH = path;
  }

  async function preview(state) {
    const log = join(cwd, 'dashboard.log');
    if (state.url) {
      try {
        await fetch(state.url, { method: 'HEAD', signal: AbortSignal.timeout(1000) });
      } catch { delete state.url; }
    }
    if (!state.url) {
      const file = await open(log, 'w', 0o600);
      const child = spawn(process.execPath, [cli, '-s=agent', 'show', '--host=127.0.0.1', '--port=0'], {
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
    await execute(opener, [state.url], { timeout: 5000 }).catch(() => {});
    return `Open ${state.url} in your browser.`;
  }
  return { run, setup, preview };
}
