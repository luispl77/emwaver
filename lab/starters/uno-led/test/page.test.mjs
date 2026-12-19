// node lab/starters/uno-led/test/page.test.mjs   (from the repo root; ~40 s)
// Loads web/index.html in headless Chromium with navigator.serial replaced by a fake Uno (Optiboot + the LED
// firmware's protocol, test/fake-led-uno.mjs). Checks: the panel is disabled until the board answers; a blank board
// gets "no answer"; Flash writes the HEX, reopens the port and sends '?'; the switch, pattern buttons and speed
// slider send the right commands and the page follows the replies (state, led 1/0, led blink). Screenshots at
// 1280x800 and 390x844 into .vidwork/starters/uno-led-{d,m}.png.
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pw from '/home/dev/continualmi/web/school-video/node_modules/playwright/index.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const OUT = root + '.vidwork/starters/'; mkdirSync(OUT, { recursive: true });
const MOUNTS = {
  '/lib/uno-led/': root + 'lab/starters/uno-led/web/',
  '/__fake/': root + 'lab/tests/flashers/',
  '/__test/': root + 'lab/starters/uno-led/test/',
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
const base = `http://127.0.0.1:${server.address().port}/lib/uno-led/`;

const stub = (opts) => `(() => {
  let port = null;
  const make = async () => { if (port) return port; const { FakeLedUno } = await import('/__test/fake-led-uno.mjs'); port = new FakeLedUno(${JSON.stringify(opts)}); window.__fake = port; return port; };
  Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    requestPort: () => make(), getPorts: async () => (port ? [port] : []),
    addEventListener() {}, removeEventListener() {},
  } });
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
const lastCmd = async (page, want, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if ((await cmds(page)).includes(want)) return true; await sleep(50); } return false; };
const txt = (page, sel) => page.locator(sel).textContent();
const slide = (page, v) => page.evaluate((v) => { const s = document.getElementById('speed-range'); s.value = v; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); }, v);

// ---------- desktop: blank board -> no answer -> flash -> panel ----------
{
  const { ctx, page, errs } = await open(1280, 800, { flashed: false });
  check('panel disabled before connecting', await page.evaluate(() => document.getElementById('panel').disabled));
  check('hint asks to connect', /Connect the board/.test(await txt(page, '#hint')));
  await page.click('#btn-connect');
  await page.waitForFunction(() => /No answer/.test(document.getElementById('hint').textContent), null, { timeout: 9000 });
  check('blank board: "no answer, flash" hint', true, await txt(page, '#hint'));
  check('blank board: panel still disabled', await page.evaluate(() => document.getElementById('panel').disabled));
  await page.click('#btn-flash');
  try { await page.waitForFunction(() => /Flashed and verified/.test(document.getElementById('flash-status').textContent), null, { timeout: 20000 }); }
  catch (e) { console.log(await txt(page, '#flash-status'), await txt(page, '#flash-log'), errs); throw e; }
  const match = await page.evaluate(async () => {
    const { parseIntelHex } = await import('./stk500.js');
    const { data } = parseIntelHex(await (await fetch('fw/led.ino.hex')).text());
    for (let i = 0; i < data.length; i++) if (window.__fake.flash[i] !== data[i]) return 'mismatch at ' + i;
    return data.length + ' bytes match';
  });
  check('fw/led.ino.hex flashed to the fake', /match$/.test(match) && !/mismatch/.test(match), match);
  await page.waitForFunction(() => !document.getElementById('panel').disabled, null, { timeout: 6000 });
  check('after flash: port reopened, "?" sent', await lastCmd(page, '?', 3000), (await cmds(page)).join(','));
  check('panel enabled once the board answers', await page.evaluate(() => !document.getElementById('panel').disabled));
  check('switch shows On', (await page.getAttribute('#power', 'aria-checked')) === 'true');
  check('Blink pressed', (await page.getAttribute('[data-p=blink]', 'aria-pressed')) === 'true');
  check('speed shows 2.0 Hz (500 ms period)', (await txt(page, '#hz')) === '2.0 Hz', await txt(page, '#hz'));
  check('status line: connected, glowing dot', /Arduino Uno · connected over USB serial/.test(await txt(page, '#hint')) && (await page.getAttribute('#live-dot', 'class')) === 'live', await txt(page, '#hint'));

  // the dot follows led 1 / led 0 at 500 ms
  const seen = new Set();
  for (let i = 0; i < 30; i++) { seen.add(await page.evaluate(() => document.getElementById('led').classList.contains('on') && getComputedStyle(document.querySelector('#led .on')).opacity === '1')); await sleep(50); }
  check('dot lights and darkens with led 1 / led 0', seen.has(true) && seen.has(false));

  await page.click('#power');
  check('switch sends off', await lastCmd(page, 'off'));
  await page.waitForFunction(() => document.getElementById('power').getAttribute('aria-checked') === 'false');
  check('page follows state 0: LED off', (await txt(page, '#ledLabel b')) === 'OFF' && !(await page.evaluate(() => document.getElementById('led').classList.contains('on'))));
  check('Serial well shows the sent command and the reply', /› off/.test(await txt(page, '#slog')) && /state 0 blink 500/.test(await txt(page, '#slog')) && (await page.locator('#slog b').count()) > 0, (await txt(page, '#slog')).replace(/\s+/g, ' '));
  await page.click('#power');
  check('switch sends on', await lastCmd(page, 'on'));

  await page.click('[data-p=sos]');
  check('SOS sends pattern sos', await lastCmd(page, 'pattern sos'));
  await page.waitForFunction(() => document.querySelector('[data-p=sos]').getAttribute('aria-pressed') === 'true');
  check('SOS pressed after state reply', true, await txt(page, '#ledLabel'));
  await page.click('[data-p=heart]');
  check('Heartbeat sends pattern heart', await lastCmd(page, 'pattern heart'));
  await page.click('[data-p=steady]');
  check('Steady sends pattern steady', await lastCmd(page, 'pattern steady'));
  await page.waitForFunction(() => document.querySelector('#ledLabel b').textContent === 'ON');
  check('steady: LED on', true);

  await page.locator('#serial-sec summary').click();
  await page.fill('#send-input', 'bogus');
  await page.press('#send-input', 'Enter');
  await sleep(300);
  check('console sends a raw line and shows the reply', /err unknown command: bogus/.test(await txt(page, '#term')));
  await page.locator('#serial-sec summary').click();

  await page.click('[data-p=blink]');
  await slide(page, 1000);
  check('slider at max sends rate 50', await lastCmd(page, 'rate 50'), (await cmds(page)).slice(-3).join(','));
  await page.waitForFunction(() => document.getElementById('led').classList.contains('fast'), null, { timeout: 3000 });
  check('20 /s: firmware says led blink, orb blinks by itself', (await txt(page, '#ledLabel b')) === 'BLINKING' && (await txt(page, '#hz')) === '20.0 Hz', await txt(page, '#hz'));
  await slide(page, 0);
  check('slider at min sends rate 2000', await lastCmd(page, 'rate 2000'));
  await page.waitForFunction(() => document.getElementById('hz').textContent === '0.5 Hz', null, { timeout: 3000 });
  await slide(page, 376);
  check('slider back to 2 /s sends rate 500', await lastCmd(page, 'rate 500'));
  await sleep(600);
  check('a good reply clears the board error', !/bogus/.test(await txt(page, '#serial-status')), await txt(page, '#serial-status'));
  await page.waitForFunction(() => document.getElementById('led').classList.contains('on'), null, { timeout: 2000 });
  await page.screenshot({ path: OUT + 'uno-led-d.png', fullPage: true });
  check('desktop: no console errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

// ---------- phone: a board already running the firmware answers on Connect ----------
{
  const { ctx, page, errs } = await open(390, 844, { flashed: true });
  await page.click('#btn-connect');
  await page.waitForFunction(() => !document.getElementById('panel').disabled, null, { timeout: 5000 });
  check('flashed board: panel live after Connect (hello + state on reset)', (await page.getAttribute('#hint', 'data-fw')) === '1' && /connected over USB serial/.test(await txt(page, '#hint')), await txt(page, '#hint'));
  await page.waitForFunction(() => document.getElementById('led').classList.contains('on'), null, { timeout: 2000 });
  check('phone: orb is 120 px', (await page.evaluate(() => document.getElementById('led').offsetWidth)) === 120);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('phone: no horizontal overflow', overflow <= 0, overflow + ' px');
  await page.screenshot({ path: OUT + 'uno-led-m.png', fullPage: true });
  check('phone: no console errors', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

await browser.close(); server.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
