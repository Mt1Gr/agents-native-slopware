import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createSession } from '../../../skills/browsing-web/scripts/runtime.mjs';
import registerBrowser from '../../extensions/browser/index.ts';
import { sandbox, until } from '../subagents/support/pi.mjs';

test('guided clicks wake Pi, while pause and handback preserve the original tab', { skip: process.env.BROWSER_LIVE !== '1' }, async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<style>body{margin:0}input,button{display:block;width:400px;height:100px}</style>
      <input aria-label="Application"><button onclick="this.textContent='Review access'">Next step</button>
      <button onclick="this.textContent='Private update'">More</button>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, '../../extensions/browser/index.ts')],
    env: { PLAYWRIGHT_BROWSERS_PATH: resolve(chromium.executablePath(), '../../..') } });
  const tm = (...args) => pi.tm('parent', ...args);
  const screen = () => tm('capture-pane', '-p', '-S', '-', '-J');
  tm('resize-window', '-x', '160', '-y', '50');
  const site = `http://127.0.0.1:${server.address().port}`;
  pi.start.call('browser', { args: ['open', site] });
  const opened = await pi.tool();
  assert.ok(JSON.parse(opened.input).pid);
  opened.call('browser', { args: ['tab-new', site, '--isolated-context=other'] });
  (await pi.tool()).call('browser', { args: ['guide', 'labels'] });
  await until('consent', () => screen().includes('Page labels'));
  tm('send-keys', 'Down', 'Enter');
  const guide = await pi.tool();
  assert.match(guide.input, /Private link/);
  const url = await until('link', () => screen().match(/Private browser: (http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+)/)?.[1]);
  const page = await browser.newPage({ viewport: { width: 800, height: 640 } });
  await page.goto(url);
  await page.waitForSelector('canvas[width="800"]', { timeout: 5000 });
  const box = await page.locator('canvas').boundingBox();
  assert.ok(box.width >= 790 && box.height >= 590);
  const click = y => page.mouse.click(box.x + 100, box.y + y);
  const duplicate = await browser.newPage();
  await duplicate.goto(url);
  await duplicate.getByText(/Already open/).waitFor({ timeout: 3000 });
  await duplicate.close();
  await click(50);
  await page.keyboard.type('NotShared');
  await click(150);
  await sleep(1000);
  await click(150);
  await sleep(1000);
  guide.say('Use the viewer.');
  const change = await pi.input('Guided tab changed');
  assert.match(change.input, /Review access/);
  assert.doesNotMatch(change.input, /NotShared|Next step/);
  // Both clicks see Pause before either acknowledgement arrives.
  await page.getByText('Pause').evaluate(button => { button.click(); button.click(); });
  await page.getByText('Private').waitFor({ timeout: 3000 });
  await click(250);
  change.call('browser', { args: ['snapshot'] });
  const blocked = await pi.tool();
  assert.match(blocked.input, /Paused/);
  blocked.say('Waiting for handback.');
  await sleep(1000);
  assert.equal(pi.queue.length, 0);
  assert.equal(await page.getByText('Resume').isVisible(), true);
  tm('send-keys', 'Continue', 'Enter');
  (await pi.input('Continue')).call('browser', { args: ['continue'] });
  await until('handback', () => screen().includes('Hand this tab back'));
  tm('send-keys', 'Enter');
  const resumed = await pi.tool();
  assert.match(resumed.input, /NotShared/);
  assert.match(resumed.input, /Private update/);
  resumed.call('browser', { args: ['close'] });
  (await pi.tool()).say('Finished.');
});

test('only a selected crop reaches Pi, and reconnects and changed origins stay private', { skip: process.env.BROWSER_LIVE !== '1' }, async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<button style="width:300px;height:90px" onclick="location.hostname='localhost'">Other origin</button>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const session = createSession();
  t.after(() => session.close());
  const events = [];
  let url;
  const options = { consent: (_, mode) => mode, link: link => { url = link; }, observe: event => events.push(event) };
  await session.run(['open', `http://127.0.0.1:${server.address().port}`, '--account=fresh']);
  await session.run(['guide', 'screenshots'], options);
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const canvas = page.locator('canvas[width="800"]');
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  await page.getByText('Choose area', { exact: true }).click();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 70);
  await page.mouse.up();
  const jpeg = await until('crop', () => events.find(event => event.image)?.image);
  const size = await page.evaluate(async data => {
    const image = new Image();
    image.src = 'data:image/jpeg;base64,' + data;
    await image.decode();
    return [image.width, image.height];
  }, jpeg);
  assert.deepEqual(size, [180, 50]);
  assert.equal(await page.locator('#box').isVisible(), false);
  await canvas.click({ position: { x: 400, y: 300 } });
  await sleep(900);
  await page.getByText('Pause').click();
  await page.getByText('Private').waitFor();
  await page.reload();
  await canvas.waitFor();
  await page.getByText('Resume').click();
  await canvas.click({ position: { x: 50, y: 50 } });
  await page.getByText(/http:\/\/localhost:/).waitFor();
  await page.getByText('Private').waitFor();
  assert.equal(await page.getByText('Resume').isVisible(), false);
  await page.close();
  await until('disconnect', () => events.at(-1).connected === false);
  await assert.rejects(session.run(['continue'], { confirm: () => false }), /Still paused/);
  await assert.rejects(session.run(['snapshot']), /Paused/);
  assert.equal(events.filter(e => e.image || e.labels).length, 1);
});

test('guidance stays on the isolated account, waits for settlement and revokes on branch changes', { skip: process.env.BROWSER_LIVE !== '1' }, async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<style>body{margin:0}button{width:300px;height:80px}section{height:80px;overflow:auto}</style>
      <button onclick="document.querySelector('section').scrollTop=120">${req.url}</button>
      <section><div style="height:120px">Safe heading</div><div style="height:120px">Unrelated information</div></section>
      <iframe srcdoc="Help"></iframe>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  let tool, url, idle = false, selections = 0;
  const handlers = {}, messages = [];
  registerBrowser({ on(name, handler) { handlers[name] = handler; }, registerTool(definition) { tool = definition; },
    sendMessage(message) { messages.push(message.content); } });
  t.after(() => handlers.session_shutdown());
  const ctx = { hasUI: true, model: { input: ['text', 'image'] }, isIdle: () => idle, hasPendingMessages: () => false,
    ui: { select(_, choices) { selections++; return choices.at(-1); }, setStatus() {}, confirm: () => true,
      notify(text) { url = text.split(' ')[2].split('\n')[0]; } } };
  const run = async (...args) => (await tool.execute('test', { args }, undefined, undefined, ctx)).content[0].text;
  const origin = `http://127.0.0.1:${server.address().port}`;
  await run('open', origin + '/first', '--account=fresh');
  await run('tab-new', origin + '/second', '--isolated-context=other');
  await run('guide', 'both');
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  const canvas = page.locator('canvas[width="800"]');
  await canvas.waitFor();
  await canvas.click({ position: { x: 400, y: 300 } });
  await sleep(1000);
  handlers.agent_end?.({});
  await sleep(250);
  assert.equal(messages.length, 0);
  idle = true;
  handlers.agent_settled({ aborted: false });
  assert.match(messages[0], /second/);
  const box = await canvas.boundingBox();
  await page.getByText('Choose area').click();
  await page.mouse.move(box.x + 5, box.y + 85);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 135);
  await page.mouse.up();
  await until('safe crop outside iframe', () => messages[1]?.[1]?.type === 'image');
  await canvas.click({ position: { x: 100, y: 40 } });
  await page.getByText('Private').waitFor();
  await sleep(900);
  assert.equal(messages.length, 2);
  idle = false;
  await page.getByText('Resume').click();
  await sleep(1000);
  await handlers.session_tree();
  idle = true;
  handlers.agent_settled({ aborted: false });
  await page.getByText('Private').waitFor();
  assert.equal(await page.getByText('Resume').isVisible(), false);
  assert.equal(messages.length, 2);
  await run('guide', 'both');
  await until('fresh consent', () => messages.length === 3);
  assert.equal(selections, 2);
  await run('guide', 'screenshots');
  await page.getByText('Choose a safe area').waitFor();
  assert.equal(selections, 3);
  assert.match(await run('continue'), /second/);
});
