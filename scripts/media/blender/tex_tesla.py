#!/usr/bin/env python3
"""The EMWaver board for the Tesla film, read from the merged board's EasyEDA source (no hand-drawn board).
   python3 scripts/media/blender/tex_tesla.py   -> .vidwork/blender-tesla/tex/{board.json, board_color.png, board_metal.png}

hardware/merged-board/render-board.py draws the board (matte black mask, ENIG pads, off-white silk) as an SVG; this
script runs it, crops the SVG to the board outline, rasterises it with Playwright Chromium (rasterise.mjs) as the
colour map and again with only the pads white as the metal map, and writes board.json: the outline as a polygon and
every part's body (position, size, height, kind) in the board frame scene_tesla.py builds in.

Board frame (metres): X across the board, Y along it, Z up from the top face. The USB-C edge is Y = 0, the board runs
to Y = -0.0496, the plug's axis is X = 0. Seen from +Z it is the EasyEDA top view turned 180 degrees, so the plug points
up into the phone. EasyEDA units are 10 mil (0.254 mm).
"""
import json, math, os, re, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../.."))
SRC = os.path.join(ROOT, "hardware/merged-board/easyeda/EMWaver-pcb.json")
OUT = os.path.join(ROOT, ".vidwork/blender-tesla/tex")
os.makedirs(OUT, exist_ok=True)
K = 0.000254                       # metres per EasyEDA unit
PXMM = 60                          # texture pixels per mm

# ---------------------------------------------------------------- the reference SVG
svg_full = os.path.join(OUT, "board-full.svg")
subprocess.run(["python3", os.path.join(ROOT, "hardware/merged-board/render-board.py"), SRC, svg_full], check=True)
svg = open(svg_full).read()
d_path = re.search(r'<clipPath id="board"><path d="([^"]+)"', svg).group(1)

src = json.load(open(SRC))
usb = [s.split("~") for s in src["shape"] if s.startswith("LIB~") and "USB-C" in s.split("~")[3]][0]
CX = float(usb[1])                  # plug centre across the board
YE = None                           # the USB edge: the outline's largest y


def arc_pts(x0, y0, r, large, sweep, x1, y1, n=None):
    """SVG endpoint arc (circle) -> points after (x0, y0), ending at (x1, y1)"""
    dx, dy = (x0 - x1) / 2, (y0 - y1) / 2
    d2 = dx * dx + dy * dy
    r = max(r, math.sqrt(d2) + 1e-9)
    f = math.sqrt(max(0.0, (r * r - d2) / d2))
    if large == sweep:
        f = -f
    cx, cy = (x0 + x1) / 2 + f * dy, (y0 + y1) / 2 - f * dx
    a0 = math.atan2(y0 - cy, x0 - cx)
    a1 = math.atan2(y1 - cy, x1 - cx)
    da = a1 - a0
    if sweep and da < 0:
        da += 2 * math.pi
    if not sweep and da > 0:
        da -= 2 * math.pi
    n = n or max(3, int(abs(da) / math.radians(12)) + 1)
    return [(cx + r * math.cos(a0 + da * k / n), cy + r * math.sin(a0 + da * k / n)) for k in range(1, n + 1)]


tok = re.findall(r"[MLAZ]|[-\d.]+", d_path)
pts, i, cur = [], 0, None
while i < len(tok):
    c = tok[i]
    if c in "ML":
        cur = (float(tok[i + 1]), float(tok[i + 2]))
        pts.append(cur)
        i += 3
    elif c == "A":
        r, _, _, large, sweep, x1, y1 = map(float, tok[i + 1:i + 8])
        pts += arc_pts(cur[0], cur[1], r, int(large), int(sweep), x1, y1)
        cur = (x1, y1)
        i += 8
    else:
        i += 1
clean = []
for p in pts:                        # drop near-duplicates (the outline's joins)
    if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 0.05:
        clean.append(p)
if math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 0.05:
    clean.pop()
xs, ys = [p[0] for p in clean], [p[1] for p in clean]
MINX, MAXX, MINY, MAXY = min(xs), max(xs), min(ys), max(ys)
YE = MAXY


def bx(x):
    return -(x - CX) * K


def by(y):
    return (y - YE) * K


outline = [(round(bx(x), 7), round(by(y), 7)) for x, y in clean]
# counter-clockwise seen from +Z (Blender's bmesh face from these points then faces +Z)
area = sum(outline[j][0] * outline[(j + 1) % len(outline)][1] - outline[(j + 1) % len(outline)][0] * outline[j][1] for j in range(len(outline)))
if area < 0:
    outline.reverse()

# ---------------------------------------------------------------- parts
# body sizes in mm (length along the pads' long spread, width, height) and a kind for the material
BODY = [
    ("USB-C", None),
    ("C0402", (1.0, 0.5, 0.5, "cap")), ("R0402", (1.0, 0.5, 0.35, "res")), ("L0402", (1.0, 0.5, 0.5, "ind")),
    ("C0603", (1.6, 0.8, 0.8, "cap")), ("R0603", (1.6, 0.8, 0.45, "res")), ("R0805", (2.0, 1.25, 0.5, "res")),
    ("R2512", (6.35, 3.2, 0.55, "res")), ("LED0603", (1.6, 0.8, 0.6, "led")),
    ("SOT-23", (2.9, 1.3, 1.0, "sot")), ("UFQFPN-28", (4.0, 4.0, 0.55, "qfn")), ("QFN-20", (4.0, 4.0, 0.85, "qfn")),
    ("UDFN-4", (1.0, 1.0, 0.5, "qfn")), ("CRYSTAL", (3.2, 2.5, 0.8, "xtal")), ("SW-SMD", (6.7, 2.6, 1.4, "sw")),
    ("ANT-SMD", (16.0, 3.1, 1.65, "ant")), ("IRM-H238T", (5.1, 4.6, 1.45, "irrx")), ("NTD3535", (3.5, 3.5, 1.0, "irled")),
]
parts = []
for s in src["shape"]:
    f = s.split("~")
    if f[0] != "LIB":
        continue
    pkg = re.search(r"package`([^`]*)", f[3]).group(1)
    ref = ""
    pads = []
    for p in s.split("#@$")[1:]:
        t = p.split("~")
        if t[0] == "TEXT" and t[1] == "P":
            ref = t[10]
        if t[0] == "PAD" and t[6] == "1":
            pads.append((float(t[2]), float(t[3]), float(t[4]), float(t[5])))
    spec = next((b for k, b in BODY if k in pkg), "?")
    if spec is None:
        continue
    if spec == "?":
        print("no body for", ref, pkg)
        continue
    L, W, H, kind = spec
    x, y = float(f[1]), float(f[2])
    # long axis: the two pads' spread for 2-pad parts, else the pad cloud's longer extent
    if len(pads) == 2:
        ang = math.atan2(pads[1][1] - pads[0][1], pads[1][0] - pads[0][0])
        x, y = (pads[0][0] + pads[1][0]) / 2, (pads[0][1] + pads[1][1]) / 2
    else:
        px = [p[0] for p in pads]
        py = [p[1] for p in pads]
        ang = 0.0 if (max(px) - min(px)) >= (max(py) - min(py)) else math.pi / 2
        if kind in ("qfn", "sot", "irrx", "irled"):
            x, y = (max(px) + min(px)) / 2, (max(py) + min(py)) / 2
    if kind == "irled":
        x, y = pads[1][0], pads[1][1]              # the 3535's centre pad
    if kind == "sw":                               # the body sits between the signal pads and the mechanical tabs
        x = (min(p[0] for p in pads) + max(p[0] for p in pads)) / 2 + 0.6
        y = (min(p[1] for p in pads) + max(p[1] for p in pads)) / 2
        ang = math.pi / 2
    # board frame: x -> -x, y -> y, so an angle a becomes pi - a
    parts.append({"ref": ref, "pkg": pkg, "kind": kind, "x": round(bx(x), 6), "y": round(by(y), 6),
                  "rot": round(math.pi - ang, 5), "l": L / 1000, "w": W / 1000, "h": H / 1000})

plug = {"x": round(bx(float(usb[1])), 6), "edge": 0.0, "pads_from": round(by(3975.0), 6)}
meta = {
    "units": "metres, board frame (see tex_tesla.py)",
    "outline": outline, "thickness": 0.001,
    "size": [round((MAXX - MINX) * K, 5), round((MAXY - MINY) * K, 5)],
    "uv": {"note": "u = (CX - X/K - MINX)/(MAXX-MINX), v = 1 - (YE + Y/K - MINY)/(MAXY-MINY)",
           "K": K, "CX": CX, "YE": YE, "MINX": MINX, "MAXX": MAXX, "MINY": MINY, "MAXY": MAXY},
    "plug": plug, "parts": parts,
}
json.dump(meta, open(os.path.join(OUT, "board.json"), "w"), indent=1)

# ---------------------------------------------------------------- textures: crop to the outline, drop the sheen and halo
w, h = MAXX - MINX, MAXY - MINY
W, H = int(round(w * K * 1000 * PXMM)), int(round(h * K * 1000 * PXMM))
body = svg[svg.index("<g clip-path"):svg.rindex("</g>") + 4]
body = body.replace(f'<path d="{d_path}" fill="url(#sheen)"/>', "")
head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{MINX} {MINY} {w} {h}" width="{W}" height="{H}">'
        f'<defs><clipPath id="board"><path d="{d_path}"/></clipPath></defs>'
        f'<rect x="{MINX}" y="{MINY}" width="{w}" height="{h}" fill="#0e0f10"/>')
color = head + body + "</svg>"
metal = color
for c, to in (("#0e0f10", "#000000"), ("#1b1d1f", "#000000"), ("#e9e6df", "#000000"), ("#c9a55c", "#ffffff")):
    metal = metal.replace(c, to)
for name, s in (("board_color", color), ("board_metal", metal)):
    open(os.path.join(OUT, name + ".svg"), "w").write(s)
    subprocess.run(["node", os.path.join(HERE, "rasterise.mjs"), os.path.join(OUT, name + ".svg"), os.path.join(OUT, name + ".png"),
                    str(W), str(H)], check=True)
print(f"board {meta['size'][0]*1000:.1f} x {meta['size'][1]*1000:.1f} mm, outline {len(outline)} pts, {len(parts)} parts, tex {W}x{H}")
for p in parts:
    print(f"  {p['ref']:<10} {p['kind']:<6} x={p['x']*1000:6.2f} y={p['y']*1000:6.2f} rot={math.degrees(p['rot']):6.1f}")
