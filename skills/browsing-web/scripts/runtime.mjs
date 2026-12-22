import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import lock from 'proper-lockfile';
import { playwright } from './playwright.mjs';
import { launchPane } from './pane.mjs';
import { fillCredential, loadCredential } from './credentials.mjs';

function name(value) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value ?? '')) throw new Error('Use a short alphanumeric name, optionally with - or _.');
  return value;
}

function lookupProfile(profiles, profile) {
  const conflict = Object.keys(profiles).find(key => key !== profile && key.toLowerCase() === profile.toLowerCase());
  if (conflict) throw new Error(`Profile names cannot differ only by case. Check the spelling of ${conflict}.`);
  return Object.hasOwn(profiles, profile) ? profiles[profile] : undefined;
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { if (e.code === 'ESRCH') return false; throw e; }
}

async function read(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}

async function save(path, data) {
  await writeFile(path + '.new', JSON.stringify(data), { mode: 0o600 });
  await rename(path + '.new', path);
}

async function exclusive(path, fn) {
  const release = await lock(path, { realpath: false, retries: { retries: 120, minTimeout: 100, maxTimeout: 500 } });
  try { return await fn(); } finally { await release(); }
}

function originOf(url) {
  if (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) return new URL(url).origin;
}

function output(result, dir) {
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  const formatted = text.replaceAll('.playwright-cli/', join(dir, '.playwright-cli') + '/');
  return formatted.length > 24000 ? formatted.slice(0, 24000) + '\nTruncated. Narrow the query or use --filename.' : formatted;
}

export function createSession(id = randomUUID()) {
  const root = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'agents-browser');
  const dir = join(root, 'sessions', name(id));
  const file = join(dir, 'session.json');
  const catalog = join(root, 'profiles.json');
  const profileDir = profile => join(root, 'profiles', name(profile));
  let viewer;

  async function stopViewer() {
    await viewer?.stop();
    viewer = undefined;
  }

  async function close(shutdown = true) {
    if (!existsSync(dir)) return;
    await exclusive(dir, async () => {
      const state = await read(file);
      if (!shutdown && state.paused && alive(state.pid)) throw new Error('Paused for human control. Wait for handback before closing.');
      await stopViewer();
      if (state.sockets) {
        const pw = playwright(dir, state.sockets);
        if (state.url) await pw.run(['show', '--kill']);
        if (state.pid) await pw.run(['close']);
        if (state.profile) await exclusive(catalog, async () => {
          const profiles = await read(catalog);
          if (profiles[state.profile]?.pid === state.pid) {
            delete profiles[state.profile].pid;
            await save(catalog, profiles);
          }
        });
        await rm(state.sockets, { recursive: true, force: true });
      }
      await rm(dir, { recursive: true, force: true });
    });
    return 'Browser closed.';
  }

  async function run(args, options = {}) {
    const [command, target] = args;
    const help = args.includes('--help') || command === '--version';
    if (!help && ['close', 'close-all', 'kill-all'].includes(command)) return (await close(false)) ?? 'Already closed.';
    if (!help && command.startsWith('-')) throw new Error('Pass the Playwright command first, followed by arguments and flags.');
    await mkdir(join(root, 'sessions'), { recursive: true, mode: 0o700 });
    return exclusive(dir, async () => {
      options.signal?.throwIfAborted();
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const state = await read(file);
      if (command === 'manual') {
        if (!originOf(target) || new URL(target).username || new URL(target).password) throw new Error('Provide a public HTTP(S) address without credentials.');
        if (state.pid || state.manual) throw new Error('A browser is already open. Preserve the current page.');
        if (options.isolated || !await options.confirm?.(`Open ${originOf(target)} in Terminal Browser? It uses synthetic input and supports local agent control. Pi will not observe or drive it.`)) return 'Use the regular browser. Provide the link and walkthrough.';
        try {
          if (!await launchPane(target, dir)) return 'No compatible split available. Provide the site link and walkthrough.';
        } catch (error) {
          return `Provide the site link and walkthrough. ${error.message}`;
        }
        state.manual = true;
        await save(file, state);
        return 'Manual pane requested. Give a walkthrough now. No automatic observation or browser control.';
      }
      if (state.manual) throw new Error('Manual browser active. Ask the user to finish and close the pane before closing the session.');
      if (!state.sockets) {
        // The CLI keys daemon lookup by the nearest .playwright ancestor.
        await mkdir(join(dir, '.playwright'), { recursive: true, mode: 0o700 });
        state.sockets = await mkdtemp(join(tmpdir(), 'pwb-'));
        await save(file, state);
      }
      const pw = playwright(dir, state.sockets);
      if (command === 'profiles') {
        const profiles = await read(catalog);
        const credentials = await read(join(root, 'credentials.json'));
        return JSON.stringify({ profiles: Object.entries(profiles).map(([profile, p]) => ({ profile, origins: p.origins, busy: alive(p.pid) })),
          credentials: Object.entries(credentials).map(([alias, c]) => ({ alias, origin: c.origin })) });
      }
      if (command === 'forget') {
        name(target);
        if (!await options.confirm?.(`Permanently delete the ${target} browser profile, including all saved logins?`)) throw new Error('Deletion not approved.');
        return exclusive(catalog, async () => {
          const profiles = await read(catalog);
          const saved = lookupProfile(profiles, target);
          if (!saved) throw new Error('Unknown profile.');
          if (alive(saved.pid)) throw new Error('Profile is in use. Close its browser first.');
          await rm(profileDir(target), { recursive: true, force: true });
          delete profiles[target];
          await save(catalog, profiles);
          return 'Profile deleted.';
        });
      }
      if (state.pid && !alive(state.pid)) throw new Error('Browser session lost. Unsaved state is gone. Close this session and verify the last outcome before retrying.');
      if (viewer?.closed) viewer = undefined;
      if (command === 'guide') {
        if (!state.pid) throw new Error('Open a permitted HTTP(S) page first.');
        if (options.isolated || !options.consent) throw new Error('Guidance requires interactive Pi. Use preview for manual takeover.');
        const methods = target ?? viewer?.methods ?? 'private';
        if (!['private','labels','screenshots','both'].includes(methods)) throw new Error('Use guide private, labels, screenshots or both.');
        if (viewer) {
          await viewer.authorize(options, methods);
          await pw.run(['tab-list'], options.signal);
          if (!viewer.connected) options.link(viewer.url);
          return 'Use the existing guide. Browser actions remain paused.';
        }
        if (state.url) throw new Error('Dashboard already open. Close the viewer with show --kill before switching to guidance.');
        viewer = await pw.guide(options, methods);
        state.paused = state.guided = true;
        await save(file, state);
        let launched = false, setup = '';
        try { launched = await launchPane(viewer.url, dir); }
        catch (error) { setup = error.message.startsWith('Offer to ') ? error.message : 'Could not open the split.'; }
        if (!launched) options.link(viewer.url);
        else if (!viewer.connected) {
          const current = viewer;
          viewer.fallback = setTimeout(() => {
            if (viewer === current && !current.closed && !current.connected) options.link(current.url);
          }, 8000).unref();
        }
        return `${launched ? 'Viewer pane requested.' : 'Private link shown to the user.'} Human controls this tab. Help with the next steps now. Wait for explicit handback. Headless sessions expire after one hour by default. ${setup}`.trim();
      }
      if (command === 'private' && viewer) {
        viewer.pause();
        return 'Observation paused. Only the user can resume in the viewer.';
      }
      if (command === 'continue') {
        if (state.guided) {
          if (!await options.confirm?.('Hand this tab back to Pi? Pi will read the page and can act again.')) throw new Error('Still paused for human control.');
          await stopViewer();
          delete state.guided;
        }
        const snapshot = await pw.run(['snapshot'], options.signal);
        state.paused = false;
        await save(file, state);
        return output(snapshot, dir);
      }
      if (command === 'show' && args.includes('--kill') && !help) {
        await stopViewer();
        if (state.url) await pw.run(['show', '--kill']);
        delete state.url;
        await save(file, state);
        return state.paused ? 'Viewer closed. Still paused.' : 'Viewer closed.';
      }
      if (command === 'preview' || (command === 'show' && !help && !args.includes('--annotate'))) {
        if (!state.pid) throw new Error('Open a page before requesting the viewer.');
        if (viewer) return 'Use the existing guided viewer. Browser actions remain paused.';
        // Dashboard input doesn't reset the headless daemon's idle timer.
        if (target !== 'watch') await pw.run(['tab-list'], options.signal);
        const url = await pw.preview(state);
        if (target !== 'watch') state.paused = true;
        await save(file, state);
        return `${url} ${state.paused ? 'Paused. Enable interactive mode in the dashboard. Warn the user: headless sessions expire after one hour by default, even while typing. Request preview again to renew. Wait for explicit handback before continue.' : 'Watching live.'}`;
      }
      if (state.paused) throw new Error('Paused for human control. Wait for explicit handback, then use continue.');
      if (command === 'credential') return fillCredential(pw, state.credential, target, options);
      if (help) return pw.run(args, options.signal);
      if (args.some(arg => /^(-s|--session|--profile)(=|$)/.test(arg))) throw new Error('Session paths are managed. Use open URL --account=name for a saved profile.');
      if (command === 'open' || command === 'attach') {
        if (state.pid) throw new Error('Already open. Use goto or tab-new to preserve the current session, or close first.');
        const origin = command === 'open' && originOf(target);
        const requested = args.find(arg => arg.startsWith('--account='))?.slice(10);
        const alias = args.find(arg => arg.startsWith('--credential='))?.slice(13);
        const launch = args.filter(arg => !/^--(account|credential)=/.test(arg) && arg !== '--raw');
        const profiles = await read(catalog);
        const matches = Object.keys(profiles).filter(key => profiles[key].origins.includes(origin));
        if (!requested && !options.isolated && matches.length > 1) throw new Error(`Ask which account to use: ${matches.join(', ')}.`);
        const profile = requested ?? (options.isolated ? undefined : matches[0]);
        const persistent = profile && profile !== 'fresh';
        const selected = persistent ? lookupProfile(profiles, profile) : undefined;
        if (persistent) {
          if (!origin) throw new Error('Open an HTTP(S) URL to use a saved profile.');
          launch.push(`--profile=${profileDir(profile)}`);
          if (options.isolated || !matches.includes(profile)) {
            if (!await options.confirm?.(`Use profile ${profile} for ${origin} and remember this association across projects?`)) throw new Error('Profile not approved. Use --account=fresh for a temporary browser.');
          }
        }
        if (command === 'open') await pw.setup(options);
        const start = async (secretsFile) => {
          options.signal?.throwIfAborted();
          const current = persistent ? await read(catalog) : {};
          const saved = persistent ? lookupProfile(current, profile) : undefined;
          if (selected?.id !== saved?.id || Boolean(selected) !== Boolean(saved)) {
            throw new Error('Profile changed while opening. Check profiles and confirm the account before retrying.');
          }
          if (alive(saved?.pid)) throw new Error(`Profile ${profile} is busy. Offer --account=fresh for a signed-out session.`);
          const result = await pw.run(launch, options.signal, secretsFile).catch(async error => {
            // A failed initial navigation can leave the CLI daemon holding the profile.
            await pw.run(['close']);
            throw error;
          });
          state.pid = result.pid;
          if (persistent) state.profile = profile;
          await save(file, state);
          if (persistent) {
            current[profile] = { id: saved?.id ?? randomUUID(), origins: [...new Set([...(saved?.origins ?? []), origin])], pid: state.pid };
            await save(catalog, current);
          }
          return output(result, dir);
        };
        const launchSession = path => persistent ? exclusive(catalog, () => start(path)) : start(path);
        if (!alias) return launchSession();
        const config = await read(join(root, 'credentials.json'));
        return loadCredential(config[name(alias)], alias, origin, dir, state, options, launchSession);
      }
      return output(await pw.run(args, options.signal), dir);
    });
  }
  return { run, close, revoke() { viewer?.revoke(); } };
}
