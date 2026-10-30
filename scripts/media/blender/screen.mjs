/*
 * EMWaver Blender film: the laptop screen's frames, rendered from screen.html (seek(t), no CSS motion).
 *
 *   node scripts/media/blender/screen.mjs stills 2 5 9 12 16 20     # seconds -> <work>/stills/screen-SS.SS.jpg
 *   node scripts/media/blender/screen.mjs frames [from] [to]         # <work>/screen/00001.jpg… (1-based, inclusive)
 *
 * Frame n (1-based) is t = (n-1)/fps, 1280x800 CSS at deviceScaleFactor 1.5 -> 1920x1200, JPEG q92.
 * `frames` skips files that exist and stops itself after --budget s (default 100; a bash call here dies at 120 s),
 * printing how far it got: run it again until it says all frames are there. Files are written whole (temp + rename).
 *   node scripts/media/blender/screen.mjs leds                       # the app LED per frame vs config.blink.rule, and its toggles
 *
 * --config <file> --page <file> (both in this folder; default config.json + screen.html) pick another film, e.g. the RFID one:
 *   node scripts/media/blender/screen.mjs frames --config rfid.json --page screen-rfid.html   # -> .vidwork/blender-rfid/screen/
 * Frames and stills go to the config's `work` folder. `leds` is the Blink film's only.
 */
import { createServer } from "node:http";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const started = Date.now();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const PLAYWRIGHT = "/home/dev/continualmi/web/school-video/node_modules/playwright/index.js";
const CHROME = (process.env.HOME || "/home/dev") + "/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";

const argv = process.argv.slice(2);
const flag = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i === -1 ? fallback : argv[i + 1]; };
const CONFIG = path.basename(flag("config", "config.json")), PAGE = path.basename(flag("page", "screen.html"));

const cfg = JSON.parse(await readFile(path.join(HERE, CONFIG), "utf8"));
const WORK = path.resolve(ROOT, cfg.work);
const [CW, CH] = cfg.screen.css, SCALE = cfg.screen.scale;
const TOTAL = Math.round(cfg.duration * cfg.fps);
const pos = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
const cmd = pos[0];

/* a throwaway server for scripts/media/blender/ and lab/ui/ only */
const MIME = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
const ALLOWED = [HERE, path.join(ROOT, "lab/ui")];
function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
      const file = path.resolve(ROOT, rel);
      if (!ALLOWED.some((a) => file.startsWith(a + path.sep))) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

async function open() {
  const { page, close } = await openPage();
  const shot = async (t) => {
    await page.evaluate((x) => window.screen_.seek(x), t);
    return page.screenshot({ type: "jpeg", quality: 92 });
  };
  return { shot, close };
}

async function openPage() {
  const { default: pw } = await import(PLAYWRIGHT);
  const { server, port } = await startServer();
  const browser = await pw.chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb", "--disable-lcd-text", "--hide-scrollbars", "--mute-audio", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: CW, height: CH }, deviceScaleFactor: SCALE });
  page.on("console", (m) => m.type() === "error" && console.error("[screen]", m.text()));
  page.on("pageerror", (e) => console.error("[screen]", e.message));
  await page.goto(`http://127.0.0.1:${port}/scripts/media/blender/${PAGE}?config=${encodeURIComponent(CONFIG)}`, { waitUntil: "networkidle" });
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60_000 });
  if ((await page.evaluate(() => document.body.dataset.ready)) !== "1") throw new Error(`${PAGE} failed to initialise`);
  return { page, close: async () => { await browser.close(); server.close(); } };
}

async function stills(times) {
  const { shot, close } = await open();
  const dir = path.join(WORK, "stills");
  await mkdir(dir, { recursive: true });
  for (const t of times) {
    const file = path.join(dir, `screen-${t.toFixed(2).padStart(5, "0")}.jpg`);
    await writeFile(file, await shot(t));
    console.log(`t=${t}s -> ${path.relative(ROOT, file)}`);
  }
  await close();
}

async function frames(from, to, budget) {
  const dir = path.join(WORK, "screen");
  await mkdir(dir, { recursive: true });
  const name = (n) => path.join(dir, `${String(n).padStart(5, "0")}.jpg`);
  const todo = [];
  for (let n = from; n <= to; n++) if (!existsSync(name(n))) todo.push(n);
  if (!todo.length) { console.log(`frames ${from}-${to}: all there`); return; }
  const { shot, close } = await open();
  let made = 0, last = 0;
  for (const n of todo) {
    if ((Date.now() - started) / 1000 > budget) break;
    const tmp = name(n) + ".part";
    await writeFile(tmp, await shot((n - 1) / cfg.fps));
    await rename(tmp, name(n));
    made++; last = n;
  }
  await close();
  const left = todo.length - made;
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  console.log(left ? `made ${made} frames (up to ${String(last).padStart(5, "0")}.jpg) in ${secs} s; ${left} of ${from}-${to} still missing: run again`
    : `made ${made} frames in ${secs} s; frames ${from}-${to} all there`);
}

/* leds: the app LED's on/off per frame, from the page, checked against an independent run of config.blink.rule */
async function leds() {
  const { page, close } = await openPage();
  const fromPage = await page.evaluate((N) => Array.from({ length: N }, (_, n) => window.screen_.ledOn(n)), TOTAL);
  await close();
  const { t: T, blink: B, fps } = cfg;
  const hz = (t) => t < T.sliderFrom ? B.hzStart : t >= T.sliderTo ? B.hzEnd
    : B.hzStart + (B.hzEnd - B.hzStart) * (0.5 - 0.5 * Math.cos(Math.PI * (t - T.sliderFrom) / (T.sliderTo - T.sliderFrom)));
  let phase = 0, bad = 0;
  const edges = [];
  for (let n = 0; n < TOTAL; n++) {          // running sum: phase(n) = sum over k < n (k from boardRuns) of hz(k/fps)/fps
    const on = n / fps >= T.boardRuns && (phase % 1) < B.duty;
    if (on !== fromPage[n]) bad++;
    if (n && on !== fromPage[n - 1]) edges.push(`${n + 1}:${on ? "on" : "off"}`);
    if (n / fps >= T.boardRuns) phase += hz(n / fps) / fps;
  }
  console.log(`LED: ${fromPage.filter(Boolean).length}/${TOTAL} frames on, ${bad} mismatches vs the rule`);
  console.log(`toggles (1-based file number:state): ${edges.join(" ")}`);
}

if (cmd === "stills") await stills(pos.slice(1).map(Number));
else if (cmd === "leds") { if (!cfg.blink) { console.log(`leds: ${CONFIG} has no blink rule`); process.exit(1); } await leds(); }
else if (cmd === "frames") await frames(Number(pos[1] || 1), Number(pos[2] || TOTAL), Number(flag("budget", 100)));
else { console.log("usage: screen.mjs stills t… | frames [from] [to] [--budget s] | leds"); process.exit(1); }
process.exit(0);
