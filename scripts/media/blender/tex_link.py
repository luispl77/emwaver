#!/usr/bin/env python3
"""The EMWaver Link for the IR film (Luís, 2026-12-05): its top texture from the photo, its outline from the Gerber, and
the parts scene_ir.py builds as boxes on it.
   python3 scripts/media/blender/tex_link.py [OUT] [--preview PNG]
       OUT (default .vidwork/blender-link/tex) <- board.json, link.json, board_color.png, board_metal.png, case.stl
       PNG (default .vidwork/blender-link/preview-parts.png): the texture with the part boxes and a 5 mm grid drawn on it

- Outline: the board outline layer (Gerber_BoardOutlineLayer.GKO) read from the Gerber zip, lines and arcs chained into
  one polygon: 36.0 x 45.0 mm with the antenna's tab on the top left (to y = 49.2) and the slide switch's notch on the
  right edge.
- Texture: hardware/emwaver-link/catalog/images/IMG_0164.webp (the bare board, top, straight on) mapped onto the
  outline's box by a homography from the four corners of the board's straight edges (measured once: a line fitted to
  each edge's wall -> board transition, the corners are the lines' crossings; hard-coded below), at PX px/mm. Outside
  the outline is the PCB's own colour. board_metal.png is white on the gold (ENIG) pads.
- Parts: the PickAndPlace centres, the body sizes measured on the corrected texture (preview-parts.png shows them);
  heights from the parts' datasheet classes (not measured: the photo is top-down).
- Case: EMWAVER_LINK_CASE.stl (mm) is a tray: a 1 mm top plate (z 0..1) with windows for the tall parts and 1 mm walls
  down to z = -4.1; the board's top face sits at z = -1.7 (the wall cut-outs' floors, the ledges under the board), so the
  plate's top is 2.7 mm above the board. Copied here as case.stl with the matrix that puts it in the board frame.

Gerber/link.json frame (mm): x right, y up the board seen from the top, origin the outline's bottom-left; the face plug
is at (18.11, 3.45). board.json is the film's board frame (metres, as tex_tesla.py's, so scene_ir.py takes either):
X = (18.11 - x) / 1000, Y = -y / 1000, Z up from the top face: the plug's axis at X = 0, the board running to -Y (out
in front of the phone's screen when seated), the antenna's tab on +X. The same board seen from +Z turned 180 degrees.
Python + PIL only.
"""
import io, json, math, os, shutil, sys, zipfile
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../.."))
HW = os.path.join(ROOT, "hardware/emwaver-link")
args = [a for a in sys.argv[1:]]
PREVIEW = os.path.join(ROOT, ".vidwork/blender-link/preview-parts.png")
if "--preview" in args:
    i = args.index("--preview")
    PREVIEW = os.path.abspath(args[i + 1])
    del args[i:i + 2]
OUT = os.path.abspath(args[0]) if args else os.path.join(ROOT, ".vidwork/blender-link/tex")
os.makedirs(OUT, exist_ok=True)
PX = 24                              # texture px per mm (the photo has about 15.5)
PLUG = (18.11, 3.45)                 # USB-C1, the face plug (PickAndPlace)
TOP_Z_IN_CASE = -1.7                 # the board's top face in the case STL's z (mm)


# ---------------------------------------------------------------- the outline from the Gerber
def gerber_outline():
    zpath = [os.path.join(HW, f) for f in sorted(os.listdir(HW)) if f.startswith("Gerber_") and f.endswith(".zip")][0]
    with zipfile.ZipFile(zpath) as z:
        name = [n for n in z.namelist() if n.upper().endswith(".GKO")][0]
        text = z.read(name).decode()
    segs, cur, mode = [], None, "G01"
    for raw in text.replace("\n", "").split("*"):
        s = raw.strip()
        if s in ("G01", "G02", "G03"):
            mode = s
            continue
        if not s.startswith("X") or not (s.endswith("D01") or s.endswith("D02")):
            continue
        v = {}
        k = None
        num = ""
        for ch in s[:-3]:
            if ch.isalpha():
                if k:
                    v[k] = int(num) / 1e5          # %FSLAX45Y45*%, mm
                k, num = ch, ""
            else:
                num += ch
        v[k] = int(num) / 1e5
        p = (v["X"], v["Y"])
        if s.endswith("D02"):
            cur = p
            continue
        if mode == "G01":
            segs.append([cur, p])
        else:                                       # arc from cur to p about cur + (I, J)
            cx, cy = cur[0] + v.get("I", 0.0), cur[1] + v.get("J", 0.0)
            r = math.hypot(cur[0] - cx, cur[1] - cy)
            a0 = math.atan2(cur[1] - cy, cur[0] - cx)
            a1 = math.atan2(p[1] - cy, p[0] - cx)
            if mode == "G03":
                while a1 <= a0:
                    a1 += 2 * math.pi
            else:
                while a1 >= a0:
                    a1 -= 2 * math.pi
            n = max(2, int(abs(a1 - a0) / math.radians(10)) + 1)
            segs.append([(cx + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n)] + [p])
        cur = p
    # chain the segments (they come in any order and direction) into one loop
    loop = segs.pop(0)
    while segs:
        end = loop[-1]
        best = min(range(len(segs)), key=lambda i: min(math.dist(end, segs[i][0]), math.dist(end, segs[i][-1])))
        s = segs.pop(best)
        if math.dist(end, s[-1]) < math.dist(end, s[0]):
            s = s[::-1]
        assert math.dist(end, s[0]) < 0.2, ("outline gap", end, s[0])     # EasyEDA leaves 0.05-0.15 mm gaps
        loop += s[1:]
    if math.dist(loop[0], loop[-1]) < 0.01:
        loop.pop()
    out = []
    for p in loop:                                  # drop repeats
        if not out or math.dist(out[-1], p) > 1e-3:
            out.append((round(p[0], 4), round(p[1], 4)))
    area = sum(out[i][0] * out[(i + 1) % len(out)][1] - out[(i + 1) % len(out)][0] * out[i][1] for i in range(len(out))) / 2
    if area < 0:
        out.reverse()
    return out


OUTLINE = gerber_outline()
MINX, MAXX = min(p[0] for p in OUTLINE), max(p[0] for p in OUTLINE)
MINY, MAXY = min(p[1] for p in OUTLINE), max(p[1] for p in OUTLINE)


# ---------------------------------------------------------------- the photo -> the outline's box
PHOTO = os.path.join(HW, "catalog/images/IMG_0164.webp")
# corners of the straight edges in the 2000x1500 photo (left x = 0.105, right x = 36.106, bottom y = 0, top y = 45.0 mm):
# each edge's last black pixel (luminance < 40: the board's shadow on the wall lies left of and below it, so a softer
# threshold lands 0.4-1.8 mm out) fitted with a line, the corners are where the lines cross (the board's corners are
# rounded, so these points are just off the copper). The top edge was fitted right of the antenna's tab.
CORNERS = [((0.105, 0.0), (699.0, 1075.2)), ((36.106, 0.0), (1249.1, 1080.5)),
           ((36.106, 45.0), (1247.2, 399.5)), ((0.105, 45.0), (711.9, 400.7))]


def solve(A, b):
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(M[r][c]))
        M[c], M[piv] = M[piv], M[c]
        for r in range(n):
            if r != c:
                f = M[r][c] / M[c][c]
                M[r] = [a - f * bb for a, bb in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def homography(pairs):
    """3x3 H (row-major, h33 = 1) with H(src) = dst for four (src, dst) pairs"""
    A, b = [], []
    for (x, y), (u, v) in pairs:
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    h = solve(A, b)
    return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1.0]]


def apply(H, p):
    x, y = p
    w = H[2][0] * x + H[2][1] * y + H[2][2]
    return ((H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w)


def matmul(A, B):
    return [[sum(A[i][k] * B[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


H_MM2PHOTO = homography(CORNERS)
TW, TH = int(round((MAXX - MINX) * PX)), int(round((MAXY - MINY) * PX))


def tex_px(x, y):
    """board mm -> texture pixel"""
    return ((x - MINX) / (MAXX - MINX) * TW, (MAXY - y) / (MAXY - MINY) * TH)


# texture pixel -> mm (affine), then mm -> photo
A_PX2MM = [[(MAXX - MINX) / TW, 0, MINX], [0, -(MAXY - MINY) / TH, MAXY], [0, 0, 1]]
Hc = matmul(H_MM2PHOTO, A_PX2MM)
coeffs = [Hc[0][0], Hc[0][1], Hc[0][2], Hc[1][0], Hc[1][1], Hc[1][2], Hc[2][0], Hc[2][1]]
photo = Image.open(PHOTO).convert("RGB")
tex = photo.transform((TW, TH), Image.PERSPECTIVE, [c / Hc[2][2] for c in coeffs], Image.BICUBIC)

# outside the outline (and its last 0.1 mm, where the wall shows through the photo's edge blur): the PCB's colour
mask = Image.new("L", (TW, TH), 0)
ImageDraw.Draw(mask).polygon([tex_px(*p) for p in OUTLINE], fill=255)
inner = mask.filter(ImageFilter.MinFilter(5))
sample = tex.crop((int(tex_px(7.5, 2.0)[0]), int(tex_px(7.5, 2.0)[1]), int(tex_px(10.0, 1.0)[0]), int(tex_px(10.0, 1.0)[1])))
px_ = sorted((sample.getpixel((x, y)) for y in range(sample.size[1]) for x in range(sample.size[0])), key=sum)
PCB_RGB = px_[len(px_) // 2]                       # median: bare solder mask left of the face plug
color = Image.composite(tex, Image.new("RGB", (TW, TH), PCB_RGB), inner)
color.save(os.path.join(OUT, "board_color.png"))

# metal: the gold pads (warm, bright, saturated), slightly grown
metal = Image.new("L", (TW, TH), 0)
mp, cp = metal.load(), color.load()
for y in range(TH):
    for x in range(TW):
        r, g, b = cp[x, y]
        if r > 120 and g > 85 and b < 0.72 * r and r - b > 45:
            mp[x, y] = 255
metal = metal.filter(ImageFilter.MaxFilter(3))
metal = Image.composite(metal, Image.new("L", (TW, TH), 0), inner)
metal.save(os.path.join(OUT, "board_metal.png"))


# ---------------------------------------------------------------- the parts modelled in 3D (mm, the Gerber frame)
# x, y: body centre; sx, sy: body size along x and y; h: height above the top face. ref/kind as the scene builds them.
# Measured on board_color.png with a 1 mm grid; where a tall part's top is shifted by the photo's parallax (CN1, U2) the
# PickAndPlace centre and the datasheet body are used, and the case's plate windows agree with them.
PARTS = [
    # ref        kind      x      y      sx     sy     h     note
    ("U1",      "e07pcb", 10.35, 23.25, 20.10, 13.50, 0.90, "EBYTE E07-400M10S radio module: its green PCB"),
    ("U1_CAN",  "e07",    12.22, 22.70, 15.45, 11.80, 2.20, "its shield can (the photo's label on top); L-shaped like the case's window,"),
    ("U1_CAN2", "e07",     2.88, 21.10,  3.25,  8.60, 2.20, "its lower-left leg, beside the u.FL socket (which stays flat in the photo)"),
    ("U5",      "ant",     2.65, 40.30,  3.30, 16.60, 1.60, "RainSun AN1603-433 chip antenna, on the tab"),
    ("CN1",     "hdr",    18.61, 35.00, 10.16,  5.08, 8.50, "2x4 female header PM254-2-04-S-8.5, standing"),
    ("U4",      "hdrh",   31.30, 25.30,  7.60, 20.60, 2.60, "1x8 female header X6511FRS-08, lying, sockets to +x"),
    ("USB2",    "usbc",    3.10,  6.95,  7.45,  8.94, 3.20, "USB-C receptacle, mouth to -x (over the left edge)"),
    ("SW1",     "sw",     33.50, 10.95,  2.80,  5.10, 1.40, "MSK12C02 slide switch, knob into the right notch"),
    ("IR_REC1", "irrx",   31.70, 38.40,  4.60,  4.60, 1.50, "Everlight IRM-H638T IR receiver (+ its lens dome)"),
    ("U2",      "irled",  25.76, 41.25,  3.50,  3.50, 1.00, "NTD3535I16 IR LED (the film's IR pulse)"),
    ("LED_PWR", "led",    28.65,  3.30,  0.90,  1.70, 0.60, "white power LED (the status LED: lit while plugged in)"),
    ("LED2",    "led",    21.86, 43.95,  1.60,  0.80, 0.60, "red LED"),
    ("LED3",    "led",     7.61, 31.85,  1.60,  0.80, 0.60, "blue LED"),
    ("U3",      "sot",    12.35, 11.35,  2.90,  4.00, 1.50, "AMS1117-3.3, SOT-89"),
    ("STM32F1", "qfn",    23.61, 12.00,  4.00,  4.00, 0.55, "STM32F042G6U6, UFQFPN-28"),
    ("R8",      "res",    19.61, 41.05,  6.30,  3.20, 0.55, "2512 resistor '120'"),
]
IRRX_DOME = {"x": 30.60, "y": 39.60, "r": 1.20, "z": 1.50}     # the receiver's black lens dome, centred on its top face
LONG_Y = {"ant", "sw"}                 # the scene runs these parts' long axis along the box's l (rot = 90 degrees)
FACE_PLUG = {"ref": "USB-C1", "x": PLUG[0], "y": PLUG[1], "tongue": [8.25, 2.40], "body": [8.90, 3.20],
             "body_h": 1.60, "collar": 2.70, "note": "vertical USB-C plug: its axis the board's normal; the body under the "
             "case's 1 mm plate, the tongue out through the plate's 8.6 x 2.7 slot; collar = board top -> plate top"}
GLOW = {"irled": "U2", "irrx": "IR_REC1", "status": "LED_PWR"}


def film_xy(x, y):
    return (round((PLUG[0] - x) / 1000, 6), round(-y / 1000, 6))


link = {
    "units": "mm; x right, y up, seen from the top; origin the outline's bottom-left (Gerber frame)",
    "source": {"outline": "Gerber_EMWAVER_LINK_*.zip / Gerber_BoardOutlineLayer.GKO", "photo": "catalog/images/IMG_0164.webp",
               "parts": "PickAndPlace centres, body sizes measured on board_color.png"},
    "size": [round(MAXX - MINX, 3), round(MAXY - MINY, 3)], "body_top": 45.0, "thickness": 1.6,
    "outline": [list(p) for p in OUTLINE],
    "texture": {"file": "board_color.png", "px_per_mm": PX, "covers": [MINX, MINY, MAXX, MAXY]},
    "face_plug": FACE_PLUG, "glow": GLOW, "irrx_dome": IRRX_DOME,
    "parts": [{"ref": r, "kind": k, "x": x, "y": y, "sx": sx, "sy": sy, "h": h, "note": n} for r, k, x, y, sx, sy, h, n in PARTS],
    "case": {"stl": "case.stl", "units": "mm", "size": None, "board_top_z": TOP_Z_IN_CASE,
             "board_offset": None, "note": "case (x, y, z) + board_offset = board (x, y, z from the top face)"},
}

# the case: its size, and where the board sits in it (the cavity's walls are centred on the board's 36.0 x 45.0 body)
def stl_bounds(path):
    import struct
    d = open(path, "rb").read()
    n = struct.unpack("<I", d[80:84])[0]
    lo, hi = [1e9] * 3, [-1e9] * 3
    for i in range(n):
        v = struct.unpack("<9f", d[84 + 50 * i + 12: 84 + 50 * i + 48])
        for k in range(3):
            for j in range(3):
                lo[j] = min(lo[j], v[3 * k + j]); hi[j] = max(hi[j], v[3 * k + j])
    return lo, hi, n


stl_src = os.path.join(HW, "EMWAVER_LINK_CASE.stl")
lo, hi, ntri = stl_bounds(stl_src)
shutil.copyfile(stl_src, os.path.join(OUT, "case.stl"))
off = ((MINX + MAXX) / 2 - 0.0, 22.5, -TOP_Z_IN_CASE)        # case x 0 = the body's centre line, case y 0 = y 22.5
link["case"]["size"] = [round(hi[k] - lo[k], 2) for k in range(3)]
link["case"]["board_offset"] = [round(v, 3) for v in off]
json.dump(link, open(os.path.join(OUT, "link.json"), "w"), indent=1)

# ---------------------------------------------------------------- board.json: the film's board frame (tex_tesla.py's schema)
parts = []
for r, k, x, y, sx, sy, h, n in PARTS:
    X, Y = film_xy(x, y)
    l, w, rot = (sy, sx, math.pi / 2) if k in LONG_Y else (sx, sy, 0.0)
    parts.append({"ref": r, "kind": k, "x": X, "y": Y, "rot": round(rot, 5), "l": l / 1000, "w": w / 1000, "h": h / 1000})
s = 1 / 1000
board = {
    "units": "metres, board frame (see tex_link.py)", "device": "link",
    "outline": [list(film_xy(*p)) for p in OUTLINE], "thickness": 0.0016,
    "size": [round((MAXX - MINX) * s, 5), round((MAXY - MINY) * s, 5)],
    "uv": {"note": "u = (CX - X/K - MINX)/(MAXX-MINX), v = 1 - (YE + Y/K - MINY)/(MAXY-MINY); here X/K = CX - x mm",
           "K": s, "CX": PLUG[0], "YE": MAXY + MINY, "MINX": MINX, "MAXX": MAXX, "MINY": MINY, "MAXY": MAXY},
    "plug": {"x": 0.0, "y": round(-PLUG[1] * s, 6)},
    "rig": {"plug": [0.0, round(-PLUG[1] * s, 6)], "collar": FACE_PLUG["collar"] * s, "body": FACE_PLUG["body_h"] * s,
            "tongue": [FACE_PLUG["tongue"][0] * s, FACE_PLUG["tongue"][1] * s], "body_wt": [FACE_PLUG["body"][0] * s, FACE_PLUG["body"][1] * s],
            "irled": None, "irrx": None, "status": GLOW["status"]},
    "case": {"stl": "case.stl",
             # case mm -> board frame metres: x -> (PLUG_x - (x + off_x)), y -> -(y + off_y), z -> z + off_z (a turn, no mirror)
             "matrix": [[-s, 0, 0, round((PLUG[0] - off[0]) * s, 7)], [0, -s, 0, round(-off[1] * s, 7)], [0, 0, s, round(off[2] * s, 7)], [0, 0, 0, 1]]},
    "parts": parts,
}
for p in parts:
    if p["ref"] == GLOW["irled"]:
        board["rig"]["irled"] = [p["x"], p["y"], p["h"] + 0.0013]      # the lens dome's top (scene_ir.py's IRLED_P)
board["rig"]["irrx_dome"] = [*film_xy(IRRX_DOME["x"], IRRX_DOME["y"]), IRRX_DOME["z"] * s, IRRX_DOME["r"] * s]
board["rig"]["irrx"] = [*film_xy(IRRX_DOME["x"], IRRX_DOME["y"]), (IRRX_DOME["z"] + IRRX_DOME["r"]) * s]   # the dome's top
json.dump(board, open(os.path.join(OUT, "board.json"), "w"), indent=1)

# ---------------------------------------------------------------- preview: the texture, a 5 mm grid, the part boxes
K = 2
pv = color.resize((TW * K, TH * K), Image.BICUBIC).convert("RGB")
d = ImageDraw.Draw(pv)
def P(x, y):
    u, v = tex_px(x, y)
    return (u * K, v * K)
for gx in range(0, int(MAXX) + 1, 5):
    d.line([P(gx, MINY), P(gx, MAXY)], fill=(90, 90, 90), width=1)
for gy in range(0, int(MAXY) + 1, 5):
    d.line([P(MINX, gy), P(MAXX, gy)], fill=(90, 90, 90), width=1)
d.line([P(*p) for p in OUTLINE + [OUTLINE[0]]], fill=(0, 200, 255), width=2)
COL = {"e07": (255, 220, 0), "e07pcb": (120, 255, 120), "ant": (255, 80, 80), "hdr": (0, 255, 120), "hdrh": (0, 255, 120), "usbc": (255, 140, 0),
       "sw": (255, 0, 255), "irrx": (120, 160, 255), "irled": (200, 120, 255), "led": (255, 255, 255), "sot": (160, 160, 160),
       "qfn": (160, 160, 160), "res": (160, 160, 160)}
for r, k, x, y, sx, sy, h, n in PARTS:
    d.rectangle([P(x - sx / 2, y + sy / 2), P(x + sx / 2, y - sy / 2)], outline=COL[k], width=2)
    d.text((P(x - sx / 2, y + sy / 2)[0] + 3, P(x - sx / 2, y + sy / 2)[1] + 2), r, fill=COL[k])
pp = FACE_PLUG
for (w_, h_), c in ((pp["body"], (255, 140, 0)), (pp["tongue"], (255, 255, 0))):
    d.rounded_rectangle([P(pp["x"] - w_ / 2, pp["y"] + h_ / 2), P(pp["x"] + w_ / 2, pp["y"] - h_ / 2)], radius=h_ / 2 * PX * K, outline=c, width=2)
for k_, c in (("irled", (255, 0, 255)), ("irrx", (0, 200, 255)), ("status", (255, 255, 255))):
    ref = GLOW[k_]
    x, y = [(p[2], p[3]) for p in PARTS if p[0] == ref][0]
    if k_ == "irrx":
        x, y = IRRX_DOME["x"], IRRX_DOME["y"]
        r_ = IRRX_DOME["r"] * PX * K
        cx, cy = P(x, y)
        d.ellipse([cx - r_, cy - r_, cx + r_, cy + r_], outline=c, width=2)
    cx, cy = P(x, y)
    d.ellipse([cx - 7, cy - 7, cx + 7, cy + 7], outline=c, width=2)
d.text((8, 8), f"EMWaver (Link board) {MAXX - MINX:.1f} x {MAXY - MINY:.1f} mm (Gerber), 5 mm grid, origin bottom-left", fill=(255, 255, 255))
os.makedirs(os.path.dirname(PREVIEW), exist_ok=True)
pv.save(PREVIEW)
print(f"outline {MAXX - MINX:.2f} x {MAXY - MINY:.2f} mm ({len(OUTLINE)} pts), body to y {45.0}; texture {TW}x{TH}; "
      f"case {link['case']['size']} mm, {ntri} tris; PCB colour {PCB_RGB}")
print("tab top at y 49.2 maps to photo", tuple(round(v, 1) for v in apply(H_MM2PHOTO, (2.85, MAXY))),
      "; plug centre", tuple(round(v, 1) for v in apply(H_MM2PHOTO, PLUG)))
print("->", OUT, "and", PREVIEW)
