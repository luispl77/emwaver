// node lab/starters/pico-temp/test/page.test.mjs   (from the repo root; ~30 s)
// Loads web/index.html in headless Chromium with navigator.serial and showDirectoryPicker replaced by a fake Pico
// (test/fake-pico.mjs). Checks: the panel is disabled until the board answers; Flash writes fw/temp.uf2 to the fake
// RPI-RP2 drive, finds the running board, opens it and sends '?'; readings show big, in °C and °F, with low/high
// and a drawn chart; the rate buttons send 'every'. Screenshots at 1280x800 and 390x844 into
// .vidwork/starters/pico-temp-{d,m}.png (the last 5 minutes are seeded in localStorage, as a reload keeps them).
import http from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pw from '/home/dev/continualmi/web/school-video/node_modules/playwright/index.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const OUT = root + '.vidwork/starters/'; mkdirSync(OUT, { recursive: true });
const MOUNTS = {
  '/lib/pico-temp/': root + 'lab/starters/pico-temp/web/',
  '/__test/': root + 'lab/starters/pico-temp/test/',
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/stream') {
    if (req.method === 'POST') { for await (const _ of req); res.writeHead(204); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"text":""}');
  }
  for (const [m, dir] of Object.entries(MOUNTS)) {
    if (!u.pathname.startsWith(m)) continue;
    let f = path.join(dir, decodeURIComponent(u.pathname.slice(m.length)) || 'index.html');
    if (!f.startsWith(dir)) break;
    try { if ((await stat(f)).isDirectory()) f = path.join(f, 'index.html'); const b = await readFile(f); res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); return res.end(b); }
    catch { break; }
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/lib/pico-temp/`;

const stub = (opts) => `(() => {
  let port = null;
  const make = async () => { if (port) return port; const { FakePico } = await import('/__test/fake-pico.mjs'); port = new FakePico(${JSON.stringify(opts)}); window.__fake = port; return port; };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    requestPort: async () => { const p = await make(); if (!p.running) throw new DOMException('none', 'NotFoundError'); p.granted = true; return p; },
    getPorts: async () => { const p = await make(); return p.running && p.granted ? [p] : []; },
    addEventListener() {}, removeEventListener() {},
  } });
  window.showDirectoryPicker = async () => { const { fakeDrive } = await import('/__test/fake-pico.mjs'); return fakeDrive(await make()); };
  try {   // the last 5 minutes, as the page keeps them across a reload (emw.<app>.samples)
    if (!localStorage.getItem('emw.pico-temp.samples')) {
      const now = Date.now(), s = [];
      for (let i = 285; i > 3; i -= 1) s.push({ t: now - i * 1000, c: +(26.4 + 0.9 * (1 - i / 285) + 0.25 * Math.sin(i / 9)).toFixed(1) });
      localStorage.setItem('emw.pico-temp.samples', JSON.stringify(s));
    }
  } catch {}
})();`;

const browser = await pw.chromium.launch({ executablePath: '/home/dev/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome', args: ['--no-sandbox'] });
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(w, h, opts) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript(stub(opts));
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
  await page.goto(base, { waitUntil: 'networkidle' });
  return { ctx, page, errs };
}
const cmds = (page) => page.evaluate(() => window.__fake?.cmds.slice() || []);
const waitCmd = async (page, want, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if ((await cmds(page)).includes(want)) return true; await sleep(50); } return false; };
const txt = (page, sel) => page.locator(sel).textContent();
const disabled = (page) => page.evaluate(() => document.getElementById('panel').disabled);
// blue line pixels on the canvas (#1fa8ff)
const bluePixels = (page) => page.evaluate(() => {
  const c = document.getElementById('chart'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 80 && d[i + 1] > 130 && d[i + 2] > 200 && d[i + 3] > 200) n++;
  return n;
});

// ---------- desktop: a board in BOOTSEL -> Flash -> running -> readings ----------
{
  const { ctx, page, errs } = await open(1280, 800, { running: false, granted: true });
  check('panel disabled before connecting', await disabled(page));
  check('hint asks to connect', /Connect the board/.test(await txt(page, '#hint')));
  check('kept readings shown as last reading', /Last reading 2\d\.\d °C/.test(await txt(page, '#sub')), await txt(page, '#sub'));
  check('kept readings drawn (dimmed) before connecting', (await bluePixels(page)) === 0 && /°C/.test(await txt(page, '#lo')), await txt(page, '#lo'));
  await page.click('#btn-flash');
  await page.waitForFunction(() => /rebooted into the thermometer/.test(document.getElementById('flash-status').textContent), null, { timeout: 15000 });
  const uf2 = readFileSync(root + 'lab/starters/pico-temp/web/fw/temp.uf2');
  const same = await page.evaluate((n) => window.__fake.written?.length === n, uf2.length);
  const firstLast = await page.evaluate(() => [...window.__fake.written.slice(0, 8), ...window.__fake.written.slice(-4)]);
  check('fw/temp.uf2 written to the RPI-RP2 drive', same && firstLast.join() === [...uf2.subarray(0, 8), ...uf2.subarray(-4)].join(), uf2.length + ' bytes');
  await page.waitForFunction(() => !document.getElementById('panel').disabled, null, { timeout: 15000 });
  check('after flash: running board found, port opened, "?" sent', await waitCmd(page, '?'), (await cmds(page)).join(','));
  check('panel enabled once the board answers', !(await disabled(page)));
  await page.waitForFunction(() => /^2\d\.\d$/.test(document.getElementById('big').firstChild.textContent), null, { timeout: 3000 });
  const c = +(await page.evaluate(() => document.getElementById('big').firstChild.textContent));
  check('reading shown big in °C', c > 26 && c < 28.5 && (await txt(page, '#big-unit')) === '°C', String(c));
  check('chart drawn in the live colour', (await bluePixels(page)) > 300, (await bluePixels(page)) + ' px');
  await page.click('[data-u=F]');
  const f = +(await page.evaluate(() => document.getElementById('big').firstChild.textContent));
  const lastC = await page.evaluate(() => JSON.parse(localStorage.getItem('emw.pico-temp.unit')));
  check('°F toggle converts the reading', Math.abs(f - (c * 9 / 5 + 32)) < 2 && (await txt(page, '#big-unit')) === '°F' && lastC === 'F', `${c} °C -> ${f} °F`);
  check('low/high in °F', /°F/.test(await txt(page, '#lo')) && /°F/.test(await txt(page, '#hi')), `${await txt(page, '#lo')} / ${await txt(page, '#hi')}`);
  await page.click('[data-ms="5000"]');
  check('Every 5 s sends every 5000', await waitCmd(page, 'every 5000'));
  await page.waitForFunction(() => document.querySelector('[data-ms="5000"]').getAttribute('aria-pressed') === 'true', null, { timeout: 2000 });
  check('rate follows state 5000', true);
  await page.click('[data-ms="1000"]');
  check('Every 1 s sends every 1000', await waitCmd(page, 'every 1000'));
  await page.click('[data-u=C]');
  const n0 = await page.evaluate(() => window.__fake.n); await sleep(2300);
  const n1 = await page.evaluate(() => window.__fake.n);
  check('readings keep coming at 1 s', n1 - n0 >= 2, `${n1 - n0} in 2.3 s`);
  await page.locator('#serial-sec summary').click();
  await page.fill('#send-input', 'bogus'); await page.press('#send-input', 'Enter'); await sleep(300);
  check('console sends a raw line and shows the reply', /err unknown command: bogus/.test(await txt(page, '#term')));
  await page.locator('#serial-sec summary').click();
  await page.screenshot({ path: OUT + 'pico-temp-d.png', fullPage: true });
  check('desktop: no console errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ---------- phone: a board already running the thermometer answers on Connect ----------
{
  const { ctx, page, errs } = await open(390, 844, { running: true });
  await page.click('#btn-connect').catch(() => {});
  await page.waitForFunction(() => !document.getElementById('panel').disabled, null, { timeout: 5000 });
  check('running board: panel live after Connect', /firmware v1|answering/.test(await txt(page, '#hint')), await txt(page, '#hint'));
  await sleep(1200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('phone: no horizontal overflow', overflow <= 0, overflow + ' px');
  await page.screenshot({ path: OUT + 'pico-temp-m.png', fullPage: true });
  check('phone: no console errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

await browser.close(); server.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
