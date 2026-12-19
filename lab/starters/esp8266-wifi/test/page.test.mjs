// node lab/starters/<slug>/test/page.test.mjs   (from the repo root; ~45 s) — <slug> is esp32-wifi or esp8266-wifi,
// the same file in both: the folder name picks the chip.
// Loads web/index.html in headless Chromium with navigator.serial replaced by a fake board (test/fake-wifi.mjs: the
// flasher tests' fake ESP32/ESP8266 running the scanner's protocol). Checks: the panel is disabled until the board
// answers; a blank board gets "not answering"; Flash writes the firmware, reopens the port and sends '?'; Scan sends
// "scan" and the list, the sort, "(hidden)", the security pills, the BSSID on tap and the channel chart follow the
// replies; Auto sends "scan" now and again 10 s later; a reload keeps the last list. Screenshots at 1280x800 and
// 390x844 into .vidwork/starters/<slug>-{d,m}.png.
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pw from '/home/dev/continualmi/web/school-video/node_modules/playwright/index.js';

const here = fileURLToPath(new URL('../', import.meta.url));
const SLUG = path.basename(here);
const CHIP = SLUG.startsWith('esp8266') ? 'esp8266' : 'esp32';
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const OUT = root + '.vidwork/starters/'; mkdirSync(OUT, { recursive: true });
const MOUNTS = {
  [`/lib/${SLUG}/`]: here + 'web/',
  '/__fake/': root + 'lab/tests/flashers/',
  '/__test/': here + 'test/',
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
const base = `http://127.0.0.1:${server.address().port}/lib/${SLUG}/`;

const BASE_FAKE = CHIP === 'esp8266' ? ['fake-esp8266.mjs', 'FakeESP8266'] : ['fake-esp32.mjs', 'FakeESP32'];
const stub = (opts) => `(() => {
  let port = null;
  const make = async () => {
    if (port) return port;
    const m = await import('/__fake/${BASE_FAKE[0]}'), { wifiBoard } = await import('/__test/fake-wifi.mjs');
    const { md5hex } = await import('/lib/${SLUG}/md5.js');
    port = new (wifiBoard(m.${BASE_FAKE[1]}, '${CHIP}'))({ md5: md5hex, ...${JSON.stringify(opts)} });
    window.__fake = port; return port;
  };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    requestPort: () => make(), getPorts: async () => (port ? [port] : []),
    addEventListener() {}, removeEventListener() {},
  } });
})();`;

const browser = await pw.chromium.launch({ executablePath: '/home/dev/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome', args: ['--no-sandbox'] });
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + String(extra).slice(0, 300) : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(w, h, opts) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript(stub(opts));
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
  await page.goto(base);
  await page.waitForFunction(() => !document.getElementById('parts').textContent.includes('Loading'));
  return { ctx, page, errs };
}
const cmds = (page) => page.evaluate(() => window.__fake ? window.__fake.cmds.slice() : []);
const rows = (page) => page.$$eval('#nets details', (ds) => ds.map((d) => ({
  name: d.querySelector('.name').textContent, hidden: d.querySelector('.name').classList.contains('hidden'),
  meta: d.querySelector('.meta').textContent, sec: d.querySelector('.sec').textContent, weak: d.querySelector('.sec').classList.contains('weak'),
})));
const chart = (page) => page.$$eval('#chart .col .n', (ns) => ns.map((n) => Number(n.textContent || 0)));
const { NETS } = await import(here + 'test/fake-wifi.mjs');
const nets = NETS[CHIP];
const want = (ch) => nets.filter((n) => n[1] === ch).length;

// ---------- desktop: a blank board, flash, scan, expand, auto ----------
{
  const { ctx, page, errs } = await open(1280, 800, {});
  check('panel disabled before Connect', await page.$eval('#btn-scan', (b) => b.disabled) && await page.$eval('#app', (e) => e.classList.contains('off')));
  check('hint says to connect', (await page.textContent('#app-hint')).includes('Connect the board'));
  await page.click('#btn-connect');
  await page.waitForFunction(() => document.getElementById('app-hint').textContent.includes('not answering'), null, { timeout: 8000 })
    .then(() => check('blank board: "not answering" hint', true), async () => check('blank board: "not answering" hint', false, await page.textContent('#app-hint')));
  check('still disabled with a blank board', await page.$eval('#btn-scan', (b) => b.disabled));
  check('Flash firmware is the highlighted next step', await page.$eval('#btn-flash', (b) => b.classList.contains('primary')));

  await page.click('#btn-flash');
  await page.waitForFunction(() => /Flashed|failed/.test(document.getElementById('flash-status').textContent), null, { timeout: 60000 });
  const fs = await page.textContent('#flash-status');
  check('flash ok', fs.includes('Flashed'), fs);
  await page.waitForFunction(() => !document.getElementById('btn-scan').disabled, null, { timeout: 5000 })
    .then(() => check('after the flash the panel is enabled', true), () => check('after the flash the panel is enabled', false));
  await sleep(500);
  check("'?' sent after the flash", (await cmds(page)).includes('?'), JSON.stringify(await cmds(page)));

  await page.click('#btn-scan');
  await page.waitForFunction(() => document.querySelectorAll('#nets details').length > 0, null, { timeout: 5000 }).catch(() => {});
  check("Scan sends 'scan'", (await cmds(page)).filter((c) => c === 'scan').length === 1);
  const r = await rows(page);
  check(`all ${nets.length} networks listed`, r.length === nets.length, String(r.length));
  const rssis = r.map((x) => Number(x.meta.split(' ')[0]));
  check('sorted by signal, strongest first', rssis.every((v, i) => i === 0 || rssis[i - 1] >= v), rssis.join(','));
  check('hidden network shown as (hidden)', r.some((x) => x.name === '(hidden)' && x.hidden));
  const spaced = nets.find((n) => n[4].includes('  '))[4];
  check('SSID with spaces and UTF-8 kept intact', r.some((x) => x.name === spaced), JSON.stringify(r.map((x) => x.name)));
  check('open network flagged weak', r.some((x) => x.sec === 'Open' && x.weak) && r.some((x) => x.sec === 'WEP' && x.weak));
  check('WPA2 pill not weak', r.some((x) => x.sec === 'WPA2' && !x.weak));
  if (CHIP === 'esp32') check('WPA3 and WPA2/3 pills', r.some((x) => x.sec === 'WPA3') && r.some((x) => x.sec === 'WPA2/3'));
  const c = await chart(page);
  check('channel chart counts', c.length === 13 && [1, 6, 11, 13, 2].every((ch) => c[ch - 1] === want(ch)), c.join(','));
  check('summary counts the hidden one', (await page.textContent('#summary')).includes(`${nets.length} networks (1 hidden)`), await page.textContent('#summary'));
  check('firmware version and chip in the summary', (await page.textContent('#summary')).includes(`firmware 1.0 on ${CHIP.toUpperCase()}`));

  await page.locator('#nets li').nth(1).locator('summary').click();
  const dl = await page.locator('#nets li').nth(1).locator('dl').textContent();
  const second = [...nets].sort((a, b) => b[0] - a[0])[1];
  check('tap shows the BSSID and band', dl.includes(second[3]) && dl.includes('2.4 GHz'), dl);

  await page.click('.switch');
  await sleep(1200);
  check("Auto sends 'scan' at once", (await cmds(page)).filter((x) => x === 'scan').length === 2);
  check('countdown shown', /next scan in \d+ s/.test(await page.textContent('#state-text')), await page.textContent('#state-text'));
  await sleep(10500);
  check("Auto sends 'scan' again after 10 s", (await cmds(page)).filter((x) => x === 'scan').length === 3, JSON.stringify(await cmds(page)));
  await page.click('.switch');   // off again
  await sleep(600);
  check('row stays open across rescans', await page.locator('#nets li').nth(1).locator('details').evaluate((d) => d.open));
  check('console has the protocol', (await page.textContent('#term')).includes('scan done'));
  await page.screenshot({ path: OUT + `${SLUG}-d.png`, fullPage: true });
  check('no page errors (desktop)', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ---------- phone: a board already flashed, connect, scan, reload ----------
{
  const { ctx, page, errs } = await open(390, 844, { preflashed: true });
  await page.click('#btn-connect');
  if (process.env.DEBUG) for (let i = 0; i < 6; i++) { await sleep(1000); console.log(await page.evaluate(() => JSON.stringify({ t: performance.now() | 0, hint: document.getElementById('app-hint').textContent, ser: document.getElementById('serial-status').textContent, term: document.getElementById('term').textContent.slice(-200), cmds: window.__fake?.cmds, running: window.__fake?.running }))); }
  await page.waitForFunction(() => !document.getElementById('btn-scan').disabled, null, { timeout: 5000 })
    .then(() => check('flashed board: ready after Connect ("?" answered)', true), (e) => check('flashed board: ready after Connect', false, e.message));
  await sleep(500);
  check("'?' sent on Connect", (await cmds(page))[0] === '?', JSON.stringify(await cmds(page)));
  check('Flash firmware no longer highlighted', !(await page.$eval('#btn-flash', (b) => b.classList.contains('primary'))));
  await page.click('#btn-scan');
  check('button shows Scanning…', (await page.textContent('#btn-scan')).includes('Scanning'));
  await page.waitForFunction(() => document.querySelectorAll('#nets details').length > 0, null, { timeout: 5000 }).catch(() => {});
  await page.locator('#nets li').nth(0).locator('summary').click();
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  check('no horizontal scroll at 390 px', w <= 390, String(w));
  await page.screenshot({ path: OUT + `${SLUG}-m.png`, fullPage: true });
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#nets details').length > 0, null, { timeout: 5000 }).catch(() => {});
  check('reload keeps the last list', (await rows(page)).length === nets.length);
  check('reloaded list labelled "last scan"', (await page.textContent('#summary')).includes('last scan'));
  check('no page errors (phone)', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

await browser.close(); server.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
