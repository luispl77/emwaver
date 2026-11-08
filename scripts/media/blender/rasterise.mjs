/*
 * An SVG file -> PNG at an exact pixel size, with Playwright Chromium (the board textures of the Tesla film).
 *   node scripts/media/blender/rasterise.mjs in.svg out.png W H
 */
import { readFile, writeFile } from "node:fs/promises";

const PLAYWRIGHT = "/home/dev/continualmi/web/school-video/node_modules/playwright/index.js";
const CHROME = (process.env.HOME || "/home/dev") + "/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome";
const [src, out, W, H] = process.argv.slice(2);
const svg = await readFile(src, "utf8");
const { default: pw } = await import(PLAYWRIGHT);
const browser = await pw.chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-gpu", "--force-color-profile=srgb"] });
// big captures fail at scale 1 in headless Chromium: lay out at half size and capture at deviceScaleFactor 2
const w = Number(W) / 2, h = Number(H) / 2;
const page = await browser.newPage({ viewport: { width: Math.ceil(w), height: Math.ceil(h) }, deviceScaleFactor: 2 });
const inner = svg.replace(/^<\?xml[^>]*>/, "").replace(/ width="\d+" height="\d+"/, ` width="${w}" height="${h}" style="display:block"`);
await page.setContent(`<!doctype html><html><body style="margin:0;background:#000">${inner}</body></html>`);
await writeFile(out, await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: w, height: h } }));
await browser.close();
console.log(`${out} ${W}x${H}`);
