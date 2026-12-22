// Run in Node, including when Pi itself is a compiled binary. Connect to the
// CLI's own browser registry, just as the pinned Playwright dashboard does.
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';

const requireCLI = createRequire(createRequire(import.meta.url).resolve('@playwright/cli/playwright-cli.js'));
const { wsServer } = requireCLI('playwright-core/lib/utilsBundle');
const html = await readFile(new URL('./viewer.html', import.meta.url));
const [descriptor] = await readdir('servers');
const { endpoint, pipeName } = JSON.parse(await readFile(`servers/${descriptor}`, 'utf8'));
const browser = await requireCLI('playwright').chromium.connect(endpoint ?? pipeName, { timeout: 5000 });
const page = browser.contexts().flatMap(context => context.pages()).find(p => p._guid === process.argv[2]);
if (!page) throw new Error('The active tab is no longer available.');
const originalSize = page.viewportSize();
const origin = () => new URL(page.url()).origin;
const approved = origin();
if (!/^https?:\/\//.test(approved)) throw new Error('Guide requires an HTTP(S) page.');
const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
emit({ origin: approved });
const input = createInterface({ input: process.stdin });
const path = '/' + randomUUID();
let host, viewer, permission = 'private', paused = true, clip, timer, revision = 0, generation = 0;
let queue = Promise.resolve();
const keys = new Set();
const server = createServer((req, res) => {
  if (req.headers.host !== host || req.url !== path || req.method !== 'GET') return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }).end(html);
});
const sockets = new wsServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (req.headers.host !== host || req.headers.origin !== `http://${host}` || req.url !== path) return socket.destroy();
  sockets.handleUpgrade(req, socket, head, ws => {
    ws.on('error', () => ws.terminate());
    if (viewer) return ws.close(1000, 'Already open. Use the original viewer.');
    viewer = ws;
    ws.on('close', disconnect);
    ws.on('message', data => {
      let message;
      try { message = JSON.parse(data); } catch { return ws.terminate(); }
      if (viewer !== ws || !message) return;
      if (message.type === 'pause') return pause();
      queue = queue.then(() => { if (viewer === ws) return handle(message); })
        .catch(() => status('Input failed. Check the page before retrying.'));
    });
    status();
  });
});

let casting = false;
async function fit(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return;
  const scale = Math.min(1, 1920 / width, 1440 / height);
  const size = { width: Math.max(320, Math.round(width * scale)), height: Math.max(200, Math.round(height * scale)) };
  if (casting && page.viewportSize()?.width === size.width && page.viewportSize()?.height === size.height) return;
  if (clip) pause();
  if (casting) await page.screencast.stop();
  await page.setViewportSize(size);
  await page.screencast.start({ size, quality: 90, onFrame({ data }) {
    if (viewer && !viewer.bufferedAmount) viewer.send(data);
  }});
  casting = true;
}

function allowed() {
  return permission !== 'private' && origin() === approved &&
    !/log[-_]?in|sign[-_]?in|password|oauth|authenticat|verify|mfa|otp|checkout|payment|secret/i.test(page.url().slice(approved.length));
}

function status(notice = '') {
  const mode = paused ? 'Private' : clip ? 'Guiding · screenshots' : permission === 'screenshots' ? 'Choose a safe area' : 'Guiding · labels';
  viewer?.send(JSON.stringify({ origin: origin(), mode, notice, paused, generation, allowed: allowed(),
    single: permission === 'screenshots', canCrop: !paused && permission !== 'labels' }));
  emit({ mode, connected: !!viewer });
}

function invalidate() {
  revision++;
  clearTimeout(timer);
  emit({ discard: true });
}

function clearClip() {
  const guard = clip?.guard;
  clip = undefined;
  if (guard) guard.evaluate(g => g.stop()).catch(() => {}).finally(() => guard.dispose());
}

function pause() {
  generation++;
  invalidate();
  paused = true;
  clearClip();
  status();
}

// The capture phase catches scrolls inside individual panels as well as the page.
function watchScroll() {
  const { promise, resolve } = Promise.withResolvers();
  const moved = () => resolve(true);
  window.addEventListener('scroll', moved, { capture: true, once: true });
  return { promise, stop() { window.removeEventListener('scroll', moved, true); resolve(false); } };
}

// Return only visible navigation cues. Never include field values, arbitrary
// body text or markup. A private step suspends observation until human resume.
function labels({ expected, area }) {
  if (location.origin !== expected || document.querySelector('input[type=password],input[autocomplete="one-time-code"],input[autocomplete^="cc-"],[contenteditable=true]')) return null;
  for (const frame of document.querySelectorAll('iframe')) {
    const rect = frame.getBoundingClientRect();
    if (area && rect.right > area.x && rect.bottom > area.y && rect.left < area.x + area.width && rect.top < area.y + area.height) return null;
  }
  const result = [];
  for (const element of document.querySelectorAll('h1,h2,label,button,legend,[role=button],[role=alert],[role=heading]')) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight || !element.checkVisibility()) continue;
    const text = (element.getAttribute('aria-label') || (element.querySelector('input,select,textarea')
      ? [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent).join(' ')
      : element.innerText) || '').trim();
    if (/password|passcode|sign in|log in|verification code|secret|api key|credit card|recovery code/i.test(text)) return null;
    if (text && text.length <= 100 && !/\S+@\S+|[\w-]{24,}|\d{6}/.test(text)) result.push(text);
    if (result.length === 24) break;
  }
  return result;
}

function schedule(recheck = true) {
  if (!viewer || paused || !allowed() || permission === 'screenshots') return;
  invalidate();
  const current = revision;
  timer = setTimeout(async () => {
    try {
      const cues = await page.evaluate(labels, { expected: approved, area: clip?.area });
      if (revision !== current || !allowed()) return;
      if (!cues) return pause();
      let update;
      if (clip) {
        const data = await page.screenshot({ clip: clip.area, type: 'jpeg', quality: 80, timeout: 2500 });
        update = { image: data.toString('base64') };
      } else if (cues.length) update = { labels: cues };
      else if (permission !== 'labels') return status('Choose a safe area to share instead of labels.');
      if (!update || revision !== current || !allowed()) return;
      emit(update);
      // A slow form may replace its labels after the click has settled.
      if (recheck && !clip) timer = setTimeout(() => schedule(false), 1000);
    } catch {
      if (revision === current) pause();
    }
  }, 650);
}

async function release() {
  for (const key of keys) await page.keyboard.up(key).catch(() => {});
  keys.clear();
}

async function handle({ type, x, y, width, height, key, text, button, generation: seen, image }) {
  if (type === 'resize') return fit(width, height);
  if (['resume', 'clear', 'crop'].includes(type) && seen !== generation) return status();
  if (type === 'resume') {
    if (!paused || !allowed()) return status();
    paused = false;
    status(); schedule();
  } else if (type === 'clear') {
    clearClip();
    invalidate(); status();
  } else if (type === 'crop' && !paused && permission !== 'labels' && allowed()) {
    const size = page.viewportSize();
    if (!size || ![x,y,width,height].every(Number.isInteger) || x < 0 || y < 0 || width < 8 || height < 8 ||
        x + width > size.width || y + height > size.height) return pause();
    if (permission === 'screenshots') {
      // No DOM access: only share the exact pixels the human selected once.
      if (typeof image !== 'string' || !image.startsWith('/9j/')) return pause();
      emit({ image });
      return status();
    }
    clearClip();
    const guard = await page.evaluateHandle(watchScroll);
    clip = { area: { x,y,width,height }, guard };
    if (seen !== generation || !allowed()) return clearClip();
    guard.evaluate(g => g.promise).catch(() => true).then(moved => {
      if (moved && clip?.guard === guard) pause();
    });
    status(); schedule();
  } else if (type === 'blur') await release();
  else if (type === 'pointermove') await page.mouse.move(x,y);
  else if (type === 'pointerdown' || type === 'pointerup') {
    await page.mouse.move(x,y);
    const options = { button: ['left','middle','right'][button] };
    if (type === 'pointerdown') await page.mouse.down(options);
    else { await page.mouse.up(options); schedule(); }
  } else if (type === 'wheel') {
    if (clip) pause();
    await page.mouse.wheel(x,y);
  } else if (type === 'keydown') {
    if (clip) pause();
    keys.add(key); await page.keyboard.down(key);
  } else if (type === 'keyup') {
    keys.delete(key); await page.keyboard.up(key);
    if (key === 'Enter' || key === 'Tab') schedule();
  } else if (type === 'paste') {
    if (clip) pause();
    await page.keyboard.insertText(text);
  }
}

function disconnect() {
  if (!viewer) return queue;
  viewer = undefined;
  pause();
  queue = queue.then(async () => {
    await release();
    if (casting) await page.screencast.stop().catch(() => {});
    casting = false;
    if (originalSize) await page.setViewportSize(originalSize).catch(() => {});
  });
  return queue;
}

page.on('framenavigated', frame => {
  if (frame !== page.mainFrame()) return;
  if (!allowed() || clip) return pause();
  status(); schedule();
});
page.on('load', () => schedule());
page.on('popup', () => { pause(); status('A new tab opened. Return to Pi to switch tabs.'); });
page.once('close', () => process.exit());
browser.once('disconnected', () => process.exit());
input.once('close', async () => {
  server.close();
  viewer?.close(1000, 'Guidance ended.');
  await disconnect();
  await browser.close();
  process.exit();
});
input.on('line', choice => {
  if (choice === 'pause') return pause();
  if (host) pause();
  permission = choice;
  paused = !allowed();
  if (host) {
    status();
    if (viewer) schedule();
    return;
  }
  server.listen(0, '127.0.0.1', () => {
    host = `127.0.0.1:${server.address().port}`;
    emit({ url: `http://${host}${path}` });
  });
});
