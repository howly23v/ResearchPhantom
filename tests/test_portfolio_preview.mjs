// What a visitor sees when pointing at a work on the portfolio page. Needs a browser:
//   npm i --no-save playwright && npx playwright install chromium && node tests/test_portfolio_preview.mjs
import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
// Like GitHub Pages: served under /ResearchPhantom/ and answers byte ranges for video.
const server = createServer((req, res) => {
  let file = join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace('/ResearchPhantom/', '/'));
  if (file.endsWith('/')) file += 'index.html';
  if (!existsSync(file)) return res.writeHead(404).end();
  const size = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const from = range ? Number(range[1]) : 0, to = range && range[2] ? Number(range[2]) : size - 1;
  res.writeHead(range ? 206 : 200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range && { 'content-range': `bytes ${from}-${to}/${size}` }) });
  createReadStream(file, { start: from, end: to }).pipe(res);
}).listen(0);
const origin = `http://localhost:${server.address().port}`, PAGE = `${origin}/ResearchPhantom/portfolio/`;

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright').then((m) => m.default || m);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
async function visit(options, before) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, ...options });
  await context.route((url) => url.origin !== origin, (route) => route.request().resourceType() === 'document'
    ? route.fulfill({ contentType: 'text/html', body: '<h1>live site</h1>' }) : route.abort());
  const page = await context.newPage();
  if (before) await before(page);
  await page.goto(PAGE);
  return page;
}
const moving = (page) => page.$$eval('video', (all) => all.filter((v) => !v.paused && v.currentTime > 0).map((v) => v.closest('.screen').dataset.id));
const until = (page, ids) => page.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('.screen.playing video')].filter((v) => !v.paused && v.currentTime > 0).map((v) => v.closest('.screen').dataset.id)) === want, JSON.stringify(ids), { timeout: 5000 });
const tests = {
  'pointing at a work plays it, and only it': async () => {
    const page = await visit();
    assert.equal(await page.locator('video').count(), 0, 'nothing is downloaded before pointing');
    await page.hover('#work-hen h3');
    await until(page, ['hen']);
    await page.hover('#work-pocket-mine .screen');
    await until(page, ['pocket-mine']);
    await page.hover('#top');
    await until(page, []);
    assert.deepEqual(await moving(page), []);
  },
  'the caption follows the video': async () => {
    const page = await visit();
    await page.hover('#work-hen .screen');
    await until(page, ['hen']);
    const steps = await page.evaluate(() => window.PREVIEWS.hen.steps);
    for (const [at, text] of steps) {
      await page.evaluate((t) => { document.querySelector('#work-hen video').currentTime = t + 0.3; }, at);
      await page.waitForFunction((want) => document.querySelector('#work-hen .screen-step').textContent === want, text, { timeout: 2000 });
    }
  },
  'an archive row shows its screen without covering the table': async () => {
    const page = await visit();
    await page.hover('#archiveBody tr:has-text("TOKOYO") td.t');
    await until(page, ['tokoyo']);
    const [peek, table] = [await page.locator('#peek').boundingBox(), await page.locator('#archiveBody').boundingBox()];
    assert.ok(peek.x >= 0 && peek.x + peek.width <= table.x, 'the screen sits beside the table');
    await page.hover('#archiveBody tr:has-text("qa-copilot") td.t');
    await until(page, []);
    assert.equal(await page.locator('#peek.on').count(), 0, 'a work without a screen shows none');
  },
  'clicking a screen opens the live site here, closing unloads it': async () => {
    const page = await visit();
    await page.click('#work-hen .screen');
    assert.equal(await page.locator('#tryDialog[open] iframe').getAttribute('src'), 'https://hen-experience-tokyo.vercel.app');
    await page.frameLocator('#tryDialog iframe').locator('text=live site').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('iframe'));
  },
  'a work that is not public keeps its link to the code': async () => {
    const page = await visit();
    assert.equal(await page.locator('#work-tokoyo button.screen').count(), 0);
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#work-tokoyo .screen', { force: true })]);
    assert.equal(tab.url(), 'https://github.com/RyoSAKu610/tokoyo');
  },
  'keyboard focus plays the work too': async () => {
    const page = await visit();
    await page.focus('#work-hen .screen');
    await page.keyboard.press('Tab');
    await until(page, ['hen']);
  },
  'on a phone the work in the middle of the screen plays': async () => {
    const page = await visit({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    for (const id of ['researchphantom', 'hen']) {
      await page.evaluate((x) => document.querySelector(`#work-${x} .screen`).scrollIntoView({ block: 'center', behavior: 'instant' }), id);
      await until(page, [id]);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scrolling');
  },
  'reduced motion keeps screens still': async () => {
    const page = await visit({ reducedMotion: 'reduce' });
    await page.hover('#work-hen .screen');
    await page.waitForTimeout(700);
    assert.equal(await page.locator('video').count(), 0);
  },
  'previews also play for visitors who already installed the ResearchPhantom worker': async () => {
    const page = await visit({}, async (p) => {
      await p.goto(`${origin}/ResearchPhantom/manifest.json`);
      await p.goto(PAGE);
      await p.evaluate(async () => { await navigator.serviceWorker.register('../sw.js'); await navigator.serviceWorker.ready; });
      await p.waitForFunction(() => navigator.serviceWorker.controller);
    });
    assert.ok(await page.evaluate(() => navigator.serviceWorker.controller), 'the page is served through the worker');
    await page.hover('#work-hen .screen');
    await until(page, ['hen']);
  },
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try { await run(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
}
await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;
