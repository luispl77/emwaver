/*
 * EMWaver film: render scene.html frame by frame (Monte Lua's trailer method, mdl videos/trailer).
 *
 * Not a screen recording. The scene exposes seek(t); this sets the clock to frame n/fps,
 * screenshots it as JPEG q100 and pipes it to ffmpeg. Footage is pre-extracted to JPEG frames
 * (prep), so no <video> element is ever seeked in headless Chromium.
 *
 *   node scripts/media/film/render.mjs prep                         # clips -> .vidwork/film/frames/
 *   node scripts/media/film/render.mjs stills film-16x9 3 8 14 20   # look at it, seconds
 *   node scripts/media/film/render.mjs render film-16x9             # missing chunks, until --budget s (default 100)
 *   node scripts/media/film/render.mjs final film-16x9              # concat chunks -> final mp4 + contact sheet
 *   node scripts/media/film/render.mjs all [variant…]               # render + final, no budget (run detached)
 *   node scripts/media/film/render.mjs clean film-16x9              # drop the chunks (after a scene/config edit)
 *
 * Variants (config.json "variants"): film-16x9, film-9x16, home-16x9, home-9x16, bg-16x9, bg-9x16.
 *   node scripts/media/film/render.mjs app                          # the RFID page EMWaver built -> <work>/app/ (the scene needs it)
 * A bash call on this box dies after 120 s, so `render` stops at a time budget and the next call
 * resumes at the first missing chunk (chunks are written to a temp name and renamed when whole).
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, rm, rename, writeFile, stat } from "node:fs/promises";
import { existsSync, openSync, readSync, closeSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");                 // repo root
const PLAYWRIGHT = "/home/dev/continualmi/web/school-video/node_modules/playwright/index.js";
const CHROME = (process.env.HOME || "/home/dev") + "/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";
const FFMPEG = existsSync("/home/dev/.local/bin/ffmpeg") ? "/home/dev/.local/bin/ffmpeg" : "ffmpeg";

const cfg = JSON.parse(await readFile(path.join(HERE, "config.json"), "utf8"));
const WORK = path.resolve(ROOT, cfg.work);
const FR = path.join(WORK, "frames");

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
const cmd = positional[0];

function ff(args, label) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${label}`);
}
async function count(dir) {
  return (await readdir(dir)).filter((f) => f.endsWith(".jpg")).length;
}
function jpegSize(file) {
  const fd = openSync(file, "r"), buf = Buffer.alloc(65536);
  readSync(fd, buf, 0, buf.length, 0); closeSync(fd);
  for (let i = 2; i < buf.length - 9;) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error("no SOF in " + file);
}

/* ---------- prep: the two real clips -> numbered JPEG frames at the film's fps ---------- */
async function prep() {
  const { plug, card, fps } = cfg;
  for (const d of ["plug", "plugfill9", "card", "cardfill16"]) {
    await rm(path.join(FR, d), { recursive: true, force: true });
    await mkdir(path.join(FR, d), { recursive: true });
  }
  // blurred, darkened fills: portrait cover of the landscape plug clip, landscape cover of the portrait card clip
  const fill9 = "crop=608:1080:(iw-608)*0.25:0,scale=270:480,boxblur=18:3,eq=brightness=-0.16:saturation=0.8";
  const fill16 = "scale=480:-2,crop=480:270:0:(ih-270)*0.35,boxblur=18:3,eq=brightness=-0.22:saturation=0.75";
  const pDur = plug.out - plug.in;
  ff(["-ss", String(plug.in), "-t", String(pDur), "-i", plug.src, "-filter_complex",
    `[0:v]setpts=(PTS-STARTPTS)/${plug.speed},fps=${fps},split[a][b];[b]${fill9}[f]`,
    "-map", "[a]", "-q:v", "2", path.join(FR, "plug/%05d.jpg"),
    "-map", "[f]", "-q:v", "3", path.join(FR, "plugfill9/%05d.jpg")], "plug frames");
  ff(["-ss", String(plug.holdAt), "-i", plug.src, "-frames:v", "1", "-q:v", "1", path.join(FR, "hold.jpg")], "hold");
  ff(["-i", path.join(FR, "hold.jpg"), "-vf", fill9, "-q:v", "3", path.join(FR, "holdfill9.jpg")], "hold fill");
  const cDur = card.out - card.in;
  ff(["-ss", String(card.in), "-t", String(cDur), "-i", card.src, "-filter_complex",
    `[0:v]setpts=(PTS-STARTPTS)/${card.speed},fps=${fps},split[a][b];[b]${fill16}[f]`,
    "-map", "[a]", "-q:v", "2", path.join(FR, "card/%05d.jpg"),
    "-map", "[f]", "-q:v", "3", path.join(FR, "cardfill16/%05d.jpg")], "card frames");
  const c1 = jpegSize(path.join(FR, "card/00001.jpg"));
  const man = { plug: await count(path.join(FR, "plug")), card: await count(path.join(FR, "card")), cardW: c1.w, cardH: c1.h,
    from: { plug: [plug.src, plug.in, plug.out, plug.speed, plug.holdAt], card: [card.src, card.in, card.out, card.speed] } };
  await writeFile(path.join(FR, "manifest.json"), JSON.stringify(man, null, 1));
  console.log(`prep: plug ${man.plug} frames (${(man.plug / fps).toFixed(2)} s), card ${man.card} frames ${c1.w}x${c1.h} (${(man.card / fps).toFixed(2)} s), hold @ ${plug.holdAt}s`);
}

/* ---------- the browser ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
const ALLOWED = [HERE, path.join(ROOT, "lab/ui"), WORK];
function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
      const file = path.resolve(ROOT, rel);
      if (!ALLOWED.some((a) => file === a || file.startsWith(a + path.sep))) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

async function openScene(variant) {
  const V = cfg.variants[variant];
  if (!V) throw new Error(`unknown variant ${variant}; one of ${Object.keys(cfg.variants).join(", ")}`);
  const { default: pw } = await import(PLAYWRIGHT);
  const { server, port } = await startServer();
  const browser = await pw.chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb", "--disable-lcd-text", "--hide-scrollbars", "--mute-audio", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: V.width, height: V.height }, deviceScaleFactor: V.scale });
  page.on("console", (m) => m.type() === "error" && console.error("[scene]", m.text()));
  page.on("pageerror", (e) => console.error("[scene]", e.message));
  await page.goto(`http://127.0.0.1:${port}/scripts/media/film/scene.html?variant=${variant}`, { waitUntil: "networkidle" });
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60_000 });
  if ((await page.evaluate(() => document.body.dataset.ready)) !== "1") throw new Error("scene failed to initialise");
  const meta = await page.evaluate(() => ({ duration: window.scene.duration, fps: window.scene.fps, beats: window.scene.beats }));
  const close = async () => { await browser.close(); server.close(); };
  return { V, page, meta, close };
}

const segDir = (variant) => path.join(WORK, "seg", variant);
const outW = (V) => Math.round(V.width * V.scale / 2) * 2;
const outH = (V) => Math.round(V.height * V.scale / 2) * 2;

/* ---------- stills ---------- */
async function stills(variant, times) {
  const { page, meta, close } = await openScene(variant);
  console.log(`${variant}: ${meta.duration.toFixed(2)} s`, JSON.stringify(meta.beats));
  const dir = path.join(WORK, "stills");
  await mkdir(dir, { recursive: true });
  for (const t of times) {
    await page.evaluate((x) => window.scene.seek(x), t);
    const file = path.join(dir, `${variant}-${t.toFixed(2).padStart(6, "0")}.jpg`);
    await page.screenshot({ path: file, type: "jpeg", quality: 92 });
    console.log(`t=${t}s -> ${path.relative(ROOT, file)}`);
  }
  await close();
}

/* ---------- render: chunked, resumable ---------- */
async function render(variant, budgetSec) {
  const started = Date.now();
  const chunk = Number(flag("chunk", 150));
  const { V, page, meta, close } = await openScene(variant);
  const fps = cfg.fps, total = Math.round(meta.duration * fps);
  const dir = segDir(variant);
  await mkdir(dir, { recursive: true });
  const w = outW(V), h = outH(V);
  let done = 0, made = 0, lastChunk = 0;
  for (let s = 0; s < total; s += chunk) {
    const e = Math.min(total, s + chunk);
    const file = path.join(dir, `${String(s).padStart(5, "0")}-${String(e).padStart(5, "0")}.mp4`);
    if (existsSync(file)) { done += e - s; continue; }
    if (budgetSec && made > 0 && (Date.now() - started) / 1000 + lastChunk * 1.4 > budgetSec) break; // another chunk would not fit
    const tmp = file + ".part.mp4";
    const enc = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-vcodec", "mjpeg", "-r", String(fps), "-i", "-",
      "-vf", `scale=${w}:${h}:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-an", tmp], { stdio: ["pipe", "inherit", "inherit"] });
    const t0 = Date.now();
    for (let f = s; f < e; f++) {
      await page.evaluate((x) => window.scene.seek(x), f / fps);
      const buf = await page.screenshot({ type: "jpeg", quality: 100 });
      if (!enc.stdin.write(buf)) await once(enc.stdin, "drain");
    }
    enc.stdin.end();
    await once(enc, "close");
    if (enc.exitCode !== 0) throw new Error("chunk encode failed");
    await rename(tmp, file);
    made++; done += e - s; lastChunk = (Date.now() - t0) / 1000;
    console.log(`${variant}: frames ${s}-${e} in ${((Date.now() - t0) / 1000).toFixed(1)} s (${((e - s) / ((Date.now() - t0) / 1000)).toFixed(1)} fps)  ${done}/${total}`);
    if (budgetSec && (Date.now() - started) / 1000 > budgetSec) break;
  }
  await close();
  console.log(done >= total ? `${variant}: all ${total} frames rendered; run final` : `${variant}: ${done}/${total} frames; run render again`);
  return done >= total;
}

/* ---------- final: concat chunks -> one encode ---------- */
async function final(variant) {
  const V = cfg.variants[variant];
  const dir = segDir(variant);
  const files = (await readdir(dir)).filter((f) => /^\d{5}-\d{5}\.mp4$/.test(f)).sort();
  if (!files.length) throw new Error("no chunks; run render first");
  // contiguity check
  let at = 0;
  for (const f of files) { const [a, b] = f.slice(0, -4).split("-").map(Number); if (a !== at) throw new Error(`gap before ${f}`); at = b; }
  const list = path.join(dir, "list.txt");
  await writeFile(list, files.map((f) => `file '${path.join(dir, f)}'`).join("\n") + "\n");
  const out = path.join(WORK, V.out);
  ff(["-f", "concat", "-safe", "0", "-i", list, "-c:v", "libx264", "-preset", "slow", "-crf", String(V.crf),
    "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-an", "-movflags", "+faststart", out], "final encode");
  const secs = at / cfg.fps;
  const cols = 8, rows = Math.ceil(secs / cols);
  const tw = V.width > V.height ? 320 : 180;
  ff(["-i", out, "-vf", `fps=1,scale=${tw}:-2,tile=${cols}x${rows}:padding=4:color=0x222222`, "-frames:v", "1", "-q:v", "3",
    out.replace(/\.mp4$/, "-sheet.jpg")], "sheet");
  const size = (await stat(out)).size;
  console.log(`-> ${path.relative(ROOT, out)}  ${secs.toFixed(2)} s, ${(size / 1048576).toFixed(2)} MB, ${outW(V)}x${outH(V)}`);
}

/* ---------- app: screenshots of the real RFID page EMWaver built, in the state of the film's log ---------- */
// Serves lab/templates/blackpill-rfid/web at /app/blackpill-rfid/ on a throwaway port, sets the DOM to two
// moments of the real session (only what the log shows), and writes full-page PNGs + offsets to <work>/app/.
//   a: flashed, serial open (bp411-0.2 ready), scan uid=83173580 sak=8 (MIFARE Classic 1K)
//   b: the same page after "write block 0 verified" and the re-scan uid=087317ab sak=8
async function appShots() {
  const A = cfg.app;
  const webRoot = path.resolve(ROOT, A.web);
  const outDir = path.join(WORK, "app");
  await mkdir(outDir, { recursive: true });
  const server = createServer(async (req, res) => {
    try {
      const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (!p.startsWith("/app/blackpill-rfid/")) { res.writeHead(404).end(); return; }
      const file = path.resolve(webRoot, p.slice("/app/blackpill-rfid/".length) || "index.html");
      if (!file.startsWith(webRoot)) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { "content-type": ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : MIME[ext] ?? "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  const port = await new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
  const { default: pw } = await import(PLAYWRIGHT);
  const browser = await pw.chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb", "--hide-scrollbars"] });
  const page = await browser.newPage({ viewport: { width: A.shotWidth, height: 900 }, deviceScaleFactor: A.shotScale });
  await page.goto(`http://127.0.0.1:${port}/app/blackpill-rfid/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  const meta = {};
  for (const [name, st] of Object.entries(A.states)) {
    const m = await page.evaluate((st) => {
      const $ = (id) => document.getElementById(id);
      const setStatus = (id, msg, cls) => { $(id).textContent = msg; $(id).className = "status " + (cls || ""); };
      $("support").textContent = "";
      // step 1: after the flash; refreshDfu() then finds no DFU device, so the status line is back to its idle text
      $("btn-dfu-select").disabled = false; $("btn-flash").disabled = true;
      setStatus("dfu-status", st.dfu, "");
      $("bar").hidden = false; $("bar").value = 100;
      $("flash-log").textContent = st.flashLog.join("\n") + "\n";
      // step 2: port open
      $("btn-serial-open").disabled = true; $("btn-serial-close").disabled = false; $("btn-reboot-dfu").disabled = false;
      $("send-input").disabled = false; $("btn-send").disabled = false;
      setStatus("serial-status", st.serial, "ok");
      $("term").textContent = st.term.join("\n") + "\n";
      // step 3
      for (const id of ["btn-rfid-check", "btn-rfid-scan", "btn-rfid-dump", "btn-rfid-write", "btn-uid-write"]) $(id).disabled = false;
      $("btn-rfid-save").disabled = true;
      $("rfid-hint").textContent = "";
      setStatus("rfid-status", st.rfid, "ok");
      $("card-info").innerHTML = `<div><b>UID</b> <code>${st.uid}</code> · <b>SAK</b> <code>08</code><br>MIFARE Classic 1K</div>`;
      $("uid-new").value = st.uidNew || "";
      $("uid-key").value = "FFFFFFFFFFFF"; $("wr-key").value = "FFFFFFFFFFFF";
      document.activeElement && document.activeElement.blur();
      const top = (id) => Math.round($(id).getBoundingClientRect().top + scrollY);
      return { height: document.documentElement.scrollHeight, rfid: top("rfid-card"), status: top("rfid-status"), cardInfo: top("card-info"),
        uid: top("uid-new") - 40, serial: top("serial-card") };
    }, st);
    const file = path.join(outDir, `app-${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    meta[name] = { file: `app-${name}.png`, ...m };
    console.log(`app ${name}: ${path.relative(ROOT, file)} ${JSON.stringify(m)}`);
  }
  meta.width = A.shotWidth; meta.scale = A.shotScale;
  await writeFile(path.join(outDir, "app.json"), JSON.stringify(meta, null, 1));
  await browser.close(); server.close();
}

/* ---------- dispatch ---------- */
if (cmd === "prep") await prep();
else if (cmd === "app") await appShots();
else if (cmd === "stills") await stills(positional[1], positional.slice(2).map(Number));
else if (cmd === "render") await render(positional[1], Number(flag("budget", 100)));
else if (cmd === "final") await final(positional[1]);
else if (cmd === "clean") await rm(segDir(positional[1]), { recursive: true, force: true });
else if (cmd === "all") {
  const vs = positional.length > 1 ? positional.slice(1) : Object.keys(cfg.variants);
  for (const v of vs) { await render(v, 0); await final(v); }
} else {
  console.log("usage: render.mjs prep | app | stills <variant> t… | render <variant> [--budget s] | final <variant> | all [variant…] | clean <variant>");
  process.exit(1);
}
process.exit(0);
