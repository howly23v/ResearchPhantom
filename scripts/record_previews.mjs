// ポートフォリオのプレビュー動画を撮り直すスクリプト。
//
//   npm i --no-save playwright && npx playwright install chromium   （ffmpeg も必要）
//   node scripts/record_previews.mjs                       全作品
//   node scripts/record_previews.mjs hen pocket-mine       指定した作品だけ
//   node scripts/record_previews.mjs tokoyo --url tokoyo=http://localhost:8100/tokoyo/
//
// 公開URLが works.js にある作品はそのURLを撮ります。無い作品は --url で手元のURLを渡します。
// 出力: portfolio/previews/<id>.mp4, <id>.jpg, previews.js（字幕と撮影日。手で書き換えない）
//
// 仕組み: ページ内の時計（Date / performance / rAF / タイマー / CSSアニメ）を SLOW 倍遅くして撮影し、
// 書き出すときに元の速さへ戻します。遅いマシンでもコマ落ちしません。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('../portfolio/', import.meta.url));
const OUT = join(ROOT, 'previews');
const INDEX = join(OUT, 'previews.js');
const VIEW = { width: 1280, height: 800 };
const SLOW = Number(process.env.PREVIEW_SLOW || 4);

// ---- 作品ごとの台本 ---------------------------------------------------------
// say(字幕) はその時点から表示される説明。poster() はその瞬間の画面をサムネイルにする。
// cut(fn) の中は録画されない（読み込み待ちや画面の切り替えに使う）。
const SCENES = {
  researchphantom: async (a) => {
    await a.open('', 5000);
    a.say('今日の論文が並ぶ');
    await a.wait(900);
    await a.poster();
    await a.click('.cat-btn:has-text("量子")');
    a.say('分野で絞り込む');
    await a.wait(1100);
    await a.scroll(330, 900);
    await a.click('.featured-card');
    a.say('AIの動画解説を見る');
    await a.wait(5200);
  },
  'phantom-warp': async (a) => {
    await a.open('', 3000);
    a.say('時間回路を起動');
    await a.wait(900);
    await a.click('#boardBtn');
    await a.wait(500);
    a.say('時速88マイルまで加速');
    await a.wait(1700);
    await a.poster();
    await a.wait(1500);
    a.say('論文カードを発見');
    await a.wait(5000);
  },
  'neon-mythos-city': async (a) => {
    await a.open('', 6000);
    a.say('ワンタップで街へ');
    await a.wait(700);
    await a.click('.nmxP >> visible=true');
    await a.wait(1500);
    await a.cut(async (p) => { await p.waitForTimeout(16000); await p.evaluate(() => document.querySelector('.nm-agent-toggle')?.click()); await p.waitForTimeout(1200); });
    a.say('エージェントが自分で働く');
    await a.wait(1600);
    await a.poster();
    await a.wait(1900);
    await a.cut(async (p) => { await p.goto(new URL('zipangu/', a.url).href); await p.waitForTimeout(5000); await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^[✕×]$/.test(b.innerText.trim()))?.click()); });
    a.say('もしもの日本を巡る');
    await a.wait(3200);
  },
  hen: async (a) => {
    await a.open('', 3500);
    a.say('悩みを相談する');
    await a.type('input', 'My startup is about to fail. What should I do?');
    await a.click('button.primary');
    a.say('似た経験をした人が見つかる');
    await a.wait(1700);
    await a.poster();
    await a.scroll(260, 800);
    await a.wait(500);
    await a.click('button:has-text("Ask the owner")');
    a.say('本人に使用許可をお願いする');
    await a.wait(2600);
  },
  'researchphantom-daily': async (a) => {
    await a.open('', 2500);
    a.say('今日の論文を聴く');
    await a.wait(600);
    await a.poster();
    await a.click('#hero-play');
    await a.wait(1700);
    await a.click('.tab:has-text("Deutsch")');
    a.say('6言語に切り替え');
    await a.wait(1500);
    await a.click('.tab:has-text("日本語")');
    await a.wait(500);
    await a.click('.tea-entry');
    a.say('茶室でゆっくり聴く');
    await a.wait(2800);
  },
  'researchphantom-studio': async (a) => {
    await a.open('', 3500);
    a.say('一冊の本をひらく');
    await a.wait(900);
    await a.poster();
    await a.click('.obi-cta');
    await a.wait(1800);
    await a.cut(async (p) => { await p.goto(new URL('character-story.html', a.url).href); await p.waitForTimeout(3500); });
    a.say('紙芝居で読む');
    await a.scroll(400, 900);
    await a.wait(2200);
    await a.cut(async (p) => { await p.goto(new URL('data-motion.html', a.url).href); await p.waitForTimeout(3500); });
    a.say('図解で読む');
    await a.scroll(330, 900);
    await a.wait(2600);
  },
  'ascii-atelier': async (a) => {
    await a.open('', 2500);
    a.say('お題を入力');
    await a.type('#promptInput', '月を見上げる黒猫');
    await a.click('button:has-text("Generate")');
    a.say('文字だけで絵になる');
    await a.scroll(260, 700);
    await a.wait(700);
    await a.poster();
    await a.wait(1200);
    await a.cut(async (p) => { await p.goto(new URL('?mode=world', a.url).href); await p.waitForTimeout(3500); });
    a.say('そのまま歩ける世界に');
    await a.hold('d', 1700);
    await a.hold('Space', 300);
    await a.hold('d', 1500);
  },
  'pocket-mine': async (a) => {
    await a.open('', 2500);
    a.say('電池をスキャン');
    await a.wait(300);
    await a.scroll(260, 600);
    await a.click('#runScan', { scroll: false });
    await a.wait(300);
    a.say('AIが傷みと容量をチェック');
    await a.scroll(-90, 400);
    await a.wait(2600);
    a.say('搭乗できるかを判定');
    await a.wait(900);
    await a.poster();
    await a.wait(2200);
  },
  'agent-arcade': async (a) => {
    await a.open('', 2500);
    a.say('言葉を選ぶ');
    await a.wait(300);
    await a.click('button:has-text("日本語")');
    await a.wait(900);
    a.say('相棒を選ぶ');
    await a.click([700, 165]);
    await a.wait(900);
    await a.cut(async (p) => { await p.waitForTimeout(9000); await p.evaluate(() => { for (const s of ['.nm-agent-toggle', '#nmr-close-btn']) document.querySelector(s)?.click(); }); await p.waitForTimeout(1500); });
    a.say('街で取引が始まる');
    await a.wait(400);
    await a.poster();
    await a.wait(3800);
  },
  'researchphantom-lp': async (a) => {
    await a.open('', 2500);
    a.say('案内役を選ぶ');
    await a.wait(500);
    await a.poster();
    await a.click('button:has-text("Kitsune")');
    await a.wait(1000);
    a.say('論文を7つの場面でたどる');
    await a.click('button:has-text("02")');
    await a.wait(1100);
    await a.click('button:has-text("03")');
    await a.wait(1100);
    await a.click('button:has-text("05")');
    await a.wait(1600);
  },
  tokoyo: async (a) => {
    await a.open('', 3500);
    a.say('望む世界を告げる');
    await a.type('#promptInput', '静かな海と、赤い鳥居');
    await a.click('#beginBtn');
    await a.wait(1900);
    a.say('問診に答える');
    await a.click('.opt >> nth=2');
    await a.wait(1200);
    await a.cut(async (p) => {
      for (let i = 0; i < 24 && await p.evaluate(() => {
        const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity > 0.3; };
        const b = [...document.querySelectorAll('.opt, .q-next')].filter(seen);
        b[Math.min(1, b.length - 1)]?.click();
        return document.querySelectorAll('.opt, .q-next').length > 0;
      }); i++) await p.waitForTimeout(1800);
      await p.waitForTimeout(12000);
    });
    a.say('その世界に降り立つ');
    await a.drag([500, 420], [820, 380], 2600);
    await a.poster();
    await a.wait(1800);
  },
  'zawa-agent': async (a) => {
    await a.open('', 1500);
    a.say('デモ用ウォレットを確認');
    await a.wait(300);
    await a.poster();
    await a.wait(700);
    for (const s of ['#connectBtn', '#mantleBtn', '#scanBtn']) { await a.click(s, { jump: true }); await a.wait(450); }
    await a.click('#runBtn', { scroll: false });
    await a.wait(900);
    a.say('安全な道だけを比べる');
    await a.wait(1800);
    a.say('署名の前に結果を試す');
    await a.scroll(320, 900);
    await a.wait(1600);
  },
  kusama: async (a) => {
    await a.open('', 3000);
    a.say('住人が働き、市場へ向かう');
    await a.wait(1100);
    await a.poster();
    await a.wait(1100);
    await a.click('button:has-text("RECRUIT")');
    a.say('雇う仲間を選ぶ');
    await a.wait(1900);
    await a.click('button:text-is("✖")');
    a.say('疲れたら酒場でひと休み');
    await a.wait(2600);
  },
  'agent-clickhouse': async (a) => {
    await a.open('ai-agent-economy.html', 3500);
    a.say('職業を持つエージェントが取引');
    await a.wait(2200);
    await a.click('button:has-text("好景気")');
    a.say('景気を変えると相場が動く');
    await a.wait(1200);
    await a.poster();
    await a.wait(1400);
    await a.click('button:has-text("+ エージェント")');
    a.say('住人を増やす');
    await a.wait(2000);
  },
};

// ---- ページに入れる仕掛け -----------------------------------------------------
function pageShim() {
  const real = { now: performance.now.bind(performance), date: Date, raf: window.requestAnimationFrame.bind(window), to: window.setTimeout.bind(window), iv: window.setInterval.bind(window) };
  const clock = { slow: 1, r0: real.now(), v0: real.now() };
  const epoch = real.date.now() - real.now();
  const now = () => clock.v0 + (real.now() - clock.r0) / clock.slow;
  window.__previewRate = (slow) => { clock.v0 = now(); clock.r0 = real.now(); clock.slow = slow; };
  performance.now = now;
  window.Date = class extends real.date {
    constructor(...x) { if (x.length) super(...x); else super(epoch + now()); }
    static now() { return Math.round(epoch + now()); }
  };
  window.requestAnimationFrame = (cb) => real.raf(() => cb(now()));
  window.setTimeout = (cb, ms = 0, ...x) => real.to(cb, ms * clock.slow, ...x);
  window.setInterval = (cb, ms = 0, ...x) => real.iv(cb, ms * clock.slow, ...x);

  let el;
  window.__previewCursor = (x, y, down) => {
    if (!el || !el.isConnected) {
      el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:34px;height:34px;margin:-3px 0 0 -4px';
      el.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))"><path d="M4 2v17l4.6-4.2 2.9 6.6 3-1.3-2.9-6.5H18z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      document.documentElement.append(el);
    }
    el.style.transform = `translate(${x}px,${y}px) scale(${down ? 0.82 : 1})`;
    if (down) {
      const ring = document.createElement('div');
      ring.style.cssText = `position:fixed;left:${x - 26}px;top:${y - 26}px;width:52px;height:52px;border-radius:50%;border:3px solid #ffb454;z-index:2147483646;pointer-events:none`;
      document.documentElement.append(ring);
      ring.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 500, fill: 'forwards' }).onfinish = () => ring.remove();
    }
  };
}

// ---- 撮影 -------------------------------------------------------------------
async function record(browser, id, url, setup) {
  const context = await browser.newContext({ viewport: VIEW, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'dark' });
  if (setup) await setup(context);
  await context.addInitScript(pageShim);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Animation.enable');
  const dir = mkdtempSync(join(tmpdir(), 'preview-'));
  const still = join(dir, 'still.jpg');
  const frames = [];           // { file, t } t = 書き出し後の秒
  const steps = [];
  let base = 0, started = 0, on = false, mouse = [VIEW.width * 0.72, VIEW.height * 0.78];
  const clock = () => (on ? base + (Date.now() / 1000 - started) / SLOW : base);

  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (!on || metadata.timestamp < started) return;
    const file = join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, t: base + (metadata.timestamp - started) / SLOW });
  });
  const rate = async (slow) => {
    await page.evaluate((s) => window.__previewRate(s), slow);
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / slow });
  };
  const roll = async () => {
    await rate(SLOW);
    await page.evaluate(([x, y]) => window.__previewCursor(x, y, false), mouse);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VIEW.width, maxHeight: VIEW.height });
    started = Date.now() / 1000;
    on = true;
  };
  const stop = async () => {
    base = clock();
    on = false;
    await cdp.send('Page.stopScreencast');
    await rate(1);
  };
  const sleep = (ms) => page.waitForTimeout(ms * SLOW);
  const glide = async (to, ms) => {
    const from = mouse, t0 = Date.now(), total = ms * SLOW;
    for (let k = 0; k < 1;) {
      k = Math.min(1, (Date.now() - t0) / total);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      mouse = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
      await page.mouse.move(...mouse);
      await page.evaluate(([x, y]) => window.__previewCursor(x, y, false), mouse);
    }
  };
  const locate = async (target, { scroll = true, jump = false } = {}) => {
    if (Array.isArray(target)) return target;
    const el = page.locator(target).first();
    await el.waitFor({ state: 'visible', timeout: 15000 });
    let box = await el.boundingBox();
    const hidden = box.y < 0 || box.y + Math.min(box.height, 60) > VIEW.height;
    if (hidden && jump) { await el.scrollIntoViewIfNeeded(); box = await el.boundingBox(); }
    else if (hidden && scroll) { await act.scroll(box.y - VIEW.height * 0.4, 600); box = await el.boundingBox(); }
    return [box.x + box.width / 2, box.y + Math.min(box.height / 2, 200)];
  };
  const act = {
    url,
    open: async (path, warm) => { await page.goto(new URL(path, url).href, { waitUntil: 'load', timeout: 60000 }); await page.waitForTimeout(warm); await roll(); },
    wait: sleep,
    say: (label) => steps.push([steps.length ? Number(clock().toFixed(2)) : 0, label]),
    poster: async () => { await stop(); await page.evaluate(() => window.__previewCursor(-99, -99, false)); await page.screenshot({ path: still, type: 'jpeg', quality: 95 }); await roll(); },
    cut: async (fn) => { await stop(); await fn(page); await roll(); },
    scroll: (dy, ms) => page.evaluate(([d, t]) => new Promise((done) => {
      const t0 = performance.now(), y0 = scrollY;
      (function f(now) { const k = Math.min(1, Math.max(0, (now - t0) / t)); scrollTo({ top: y0 + d * (k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2), behavior: 'instant' }); k < 1 ? requestAnimationFrame(f) : done(); })(t0);
    }), [dy, ms]),
    click: async (target, opt) => {
      await glide(await locate(target, opt), 420);
      await page.evaluate(([x, y]) => window.__previewCursor(x, y, true), mouse);
      await page.mouse.down(); await sleep(70); await page.mouse.up();
      await page.evaluate(([x, y]) => window.__previewCursor(x, y, false), mouse).catch(() => {});
    },
    type: async (target, text) => {
      await act.click(target);
      await page.locator(target).first().fill('');
      const each = Math.min(85, 1300 / text.length);
      for (const ch of text) { await page.keyboard.insertText(ch); await sleep(each); }
    },
    hold: async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); },
    drag: async (from, to, ms) => { await glide(from, 200); await page.mouse.down(); await glide(to, ms); await page.mouse.up(); },
  };

  try {
    await SCENES[id](act);
    await stop();
    if (frames.length < 10) throw new Error(`${id}: コマが ${frames.length} 枚しかありません`);
    const end = base;
    const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.t ?? end) - f.t).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1).file}'\n`;
    writeFileSync(join(dir, 'list.txt'), list);
    const ff = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    const scale = 'scale=960:600:flags=lanczos';
    ff('-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', `fps=24,${scale},format=yuv420p`, '-t', end.toFixed(2),
      '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '29', '-maxrate', '900k', '-bufsize', '1800k', '-movflags', '+faststart', '-an', join(OUT, `${id}.mp4`));
    ff('-i', still, '-vf', scale, '-q:v', '5', join(OUT, `${id}.jpg`));
    console.log(`${id}: ${end.toFixed(1)}秒 ${frames.length}コマ ${(statSync(join(OUT, `${id}.mp4`)).size / 1024).toFixed(0)}KB`);
    return { seconds: Number(end.toFixed(1)), recorded: new Date().toISOString().slice(0, 7).replace('-', '.'), steps };
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 入口 -------------------------------------------------------------------
const load = (file, key) => { const c = { window: {} }; vm.runInNewContext(readFileSync(file, 'utf8'), c); return c.window[key]; };
const args = process.argv.slice(2);
const urls = {}, ids = [];
let setup = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url') { const v = args[++i], k = v.indexOf('='); urls[v.slice(0, k)] = v.slice(k + 1); }
  else if (args[i] === '--setup') setup = (await import(pathToFileURL(resolve(args[++i])))).default;
  else ids.push(args[i]);
}
const unknown = ids.filter((id) => !SCENES[id]);
if (unknown.length) throw new Error(`台本がありません: ${unknown.join(', ')}`);

const works = load(join(ROOT, 'works.js'), 'WORKS');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright').then((m) => m.default || m);
mkdirSync(OUT, { recursive: true });
const index = existsSync(INDEX) ? JSON.parse(JSON.stringify(load(INDEX, 'PREVIEWS'))) : {};
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
let failed = 0;
for (const id of ids.length ? ids : Object.keys(SCENES)) {
  const url = urls[id] || works.find((w) => w.id === id)?.links.live;
  if (!url) { console.log(`${id}: 公開URLが無いためスキップ（--url ${id}=... で指定）`); continue; }
  try {
    index[id] = await record(browser, id, url, setup);
    writeFileSync(INDEX, `// scripts/record_previews.mjs が書き出します。手で書き換えないでください。\nwindow.PREVIEWS = ${JSON.stringify(index, null, 1)};\n`);
  } catch (e) { failed++; console.error(`${id}: 失敗 ${e.message.split('\n')[0]}`); }
}
await browser.close();
process.exitCode = failed ? 1 : 0;
