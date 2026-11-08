// Playwright check of the UI against the fake device. Serve lab/apps/emwaver/ first:
//   cd lab/apps/emwaver && python3 -m http.server 8871   then   node test/ui.mjs 8871 [outdir]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('/home/dev/continualmi/web/school-video/node_modules/playwright/index.js');

const port = process.argv[2] || '8871';
const out = process.argv[3] || '/home/dev/continualmi/emwaver/.vidwork/emwapp/shots';
mkdirSync(out, { recursive: true });
const URL = `http://127.0.0.1:${port}/web/index.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// navigator.requestMIDIAccess -> the fake EMWaver (board kind from ?board=), granted MIDI permission.
const stub = (board) => {
  const real = navigator.permissions?.query?.bind(navigator.permissions);
  if (navigator.permissions) navigator.permissions.query = (d) => (d && d.name === 'midi' ? Promise.resolve({ state: 'granted' }) : real(d));
  navigator.requestMIDIAccess = async () => {
    const m = await import('/test/fake-device.mjs');
    const dev = new m.FakeEmwaver({ board, packetEveryMs: 900 });
    const access = m.fakeMidiAccess(dev);
    window.__fake = { dev, access };
    return access;
  };
};

const errors = [];
const browser = await chromium.launch({ executablePath: '/home/dev/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome' });
const checks = [];
const check = (ok, what) => { checks.push([ok, what]); if (!ok) console.log('FAIL', what); };

async function page(viewport, dsf, board = 'emwaver', midi = true) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dsf, hasTouch: dsf > 1, isMobile: dsf > 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/api\/stream|404|501/.test(m.text())) errors.push(m.text()); });
  if (midi) await p.addInitScript(stub, board);
  else await p.addInitScript(() => { delete Navigator.prototype.requestMIDIAccess; delete navigator.requestMIDIAccess; });
  await p.goto(URL);
  return p;
}

for (const [tag, viewport, dsf] of [['phone', { width: 390, height: 844 }, 2], ['desktop', { width: 1280, height: 800 }, 1]]) {
  const p = await page(viewport, dsf);
  await p.waitForFunction(() => document.querySelector('#chip').classList.contains('ok'), null, { timeout: 8000 });
  check((await p.textContent('#chip')).includes('fw 1.0.2'), `${tag}: chip shows fw`);
  // Sub-GHz: listen a while, then send
  await p.fill('#r-sync', 'D391');
  await p.click('#btn-listen');
  await sleep(2600);
  check((await p.locator('#pkt-log li').count()) > 0, `${tag}: packets logged`);
  check(/dBm|-\d/.test(await p.textContent('#rssi-now')), `${tag}: RSSI shown`);
  await p.fill('#tx-data', 'A5 5A 01 02 03 04 05 06 07 08 09 0A 0B 0C');
  await p.click('#btn-send');
  await p.waitForFunction(() => /Sent/.test(document.querySelector('#sg-status').textContent), null, { timeout: 8000 });
  await sleep(1200);
  const sent = await p.evaluate(() => window.__fake.dev.sent.length);
  check(sent === 1, `${tag}: one PKT_SEND reached the fake`);
  await p.evaluate(() => scrollTo(0, 0));
  await p.screenshot({ path: `${out}/${tag}-subghz.png`, fullPage: dsf === 1 });
  if (dsf > 1) { await p.evaluate(() => document.querySelector('#pkt-log').scrollIntoView({ block: 'center' })); await p.screenshot({ path: `${out}/${tag}-subghz-log.png` }); }
  await p.click('#btn-listen');   // stop
  await sleep(300);

  // Sampler: capture ~1.2 s, stop, replay
  await p.click('[data-tab=sampler]');
  await p.click('#btn-capture');
  await sleep(1300);
  await p.click('#btn-capture');
  await p.waitForFunction(() => /Captured|silence/.test(document.querySelector('#s-status').textContent), null, { timeout: 8000 });
  check(/Captured/.test(await p.textContent('#s-status')), `${tag}: capture made`);
  await p.click('#btn-replay');
  await p.waitForFunction(() => /Replayed|failed/.test(document.querySelector('#s-status').textContent), null, { timeout: 20000 });
  check(/Replayed/.test(await p.textContent('#s-status')), `${tag}: replay finished (${await p.textContent('#s-status')})`);
  const played = await p.evaluate(() => [window.__fake.dev.played.length, window.__fake.dev.overflow]);
  check(played[0] > 0 && !played[1], `${tag}: fake played ${played[0]} bytes, overflow ${played[1]}`);
  await p.evaluate(() => scrollTo(0, 0));
  await p.screenshot({ path: `${out}/${tag}-sampler.png`, fullPage: dsf === 1 });

  // IR
  await p.click('[data-tab=ir]');
  await p.click('#ir-sample');
  await p.click('#btn-ir');
  await p.waitForFunction(() => /Sent|failed/.test(document.querySelector('#ir-status').textContent), null, { timeout: 10000 });
  check(/Sent/.test(await p.textContent('#ir-status')), `${tag}: IR sent`);
  const cfg = await p.evaluate(() => window.__fake.dev.txConfig);
  check(cfg.pin === 0 && cfg.hz === 38000 && cfg.duty === 50, `${tag}: IR on PA0 at 38 kHz`);
  await p.screenshot({ path: `${out}/${tag}-ir.png`, fullPage: dsf === 1 });

  // Board + hot-plug
  await p.click('[data-tab=board]');
  await p.screenshot({ path: `${out}/${tag}-board.png`, fullPage: dsf === 1 });
  await p.evaluate(() => window.__fake.access.unplug());
  await sleep(200);
  check((await p.textContent('#chip')).includes('No board'), `${tag}: unplug -> No board`);
  await p.screenshot({ path: `${out}/${tag}-unplugged.png` });
  await p.evaluate(() => window.__fake.access.plug());
  await p.waitForFunction(() => document.querySelector('#chip').classList.contains('ok'), null, { timeout: 8000 });
  check(true, `${tag}: replug -> connected`);
  await p.context().close();
}

// An ISM Waver: IR must be refused.
{
  const p = await page({ width: 390, height: 844 }, 2, 'ism-waver');
  await p.waitForFunction(() => document.querySelector('#chip').classList.contains('ok'), null, { timeout: 8000 });
  await p.click('[data-tab=ir]');
  check(await p.isDisabled('#btn-ir'), 'ism-waver: IR disabled');
  await p.screenshot({ path: `${out}/phone-ir-ism.png` });
  await p.context().close();
}
// No Web MIDI at all.
{
  const p = await page({ width: 390, height: 844 }, 2, 'emwaver', false);
  await sleep(500);
  check(/Use Chrome on Android or desktop, or the EMWaver iPhone app/.test(await p.textContent('#banner')), 'no Web MIDI: plain message');
  await p.screenshot({ path: `${out}/phone-nomidi.png` });
  await p.context().close();
}

await browser.close();
const failed = checks.filter(([ok]) => !ok);
console.log(`${checks.length - failed.length}/${checks.length} checks passed`);
if (errors.length) console.log('page errors:\n' + errors.join('\n'));
process.exit(failed.length || errors.length ? 1 : 0);
