#!/usr/bin/env python3
"""Textures for the header films (Luís, 2026-12-05): the two modules that press straight onto the EMWaver's 2x4 GPIO
header CN1, and the card. Drawn with PIL (Blender's Python has no PIL).
   python3 scripts/media/blender/tex_hdr.py [OUT]   (default .vidwork/hdrfilm/tex)
       -> OUT/rfid_mod.png + rfid_mod_metal.png   the EMWaver RFID module's top face, 75 x 28 mm box (MFRC522, antenna coil; a side board: a neck, then the body)
          OUT/nrf_mod.png + nrf_mod_metal.png     the nRF24L01+ module's top face, 15.2 x 29 mm (PCB antenna)
          OUT/card.png                            an ISO card, 85.6 x 54 mm, no brand
          and the EMWaver board's own files from tex_link.py (board.json, board_color.png, board_metal.png, case.stl)
Module frame (mm): x across the header (CN1's board X), y along the module (header end +y, toward the board's USB end;
the body runs to -y), origin the header's centre; pin n at x = (1.5 - (n-1)//2) * 2.54, y = +1.27 (odd) / -1.27 (even),
as CN1 (rfid_emw_bench.py cn1_pin): pin 1 lands on CN1 pin 1. Image left = -x, image top = the header end."""
import os, sys, math, random, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../.."))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, ".vidwork/hdrfilm/tex")
os.makedirs(OUT, exist_ok=True)
PX = 40
F = "/usr/share/fonts/truetype/dejavu/"
P = 2.54


def font(size_mm, bold=False, mono=False, cond=False):
    name = "DejaVuSansMono" if mono else "DejaVuSans"
    return ImageFont.truetype(F + name + ("-Bold" if bold else "") + ".ttf", max(6, int(size_mm * PX)))


def pin_xy(n):
    return ((1.5 - (n - 1) // 2) * P, P / 2 if n % 2 else -P / 2)


class Face:
    """an image over the module's box x0..x1, y0..y1 (mm), a colour map and a metal mask"""
    def __init__(self, x0, x1, y0, y1, mask):
        self.x0, self.y1 = x0, y1
        self.w, self.h = x1 - x0, y1 - y0
        self.img = Image.new("RGB", (int(self.w * PX), int(self.h * PX)), mask)
        self.met = Image.new("L", self.img.size, 0)
        self.d, self.m = ImageDraw.Draw(self.img), ImageDraw.Draw(self.met)

    def p(self, x, y):
        return ((x - self.x0) * PX, (self.y1 - y) * PX)

    def line(self, pts, col, w, metal=False):
        q = [self.p(*a) for a in pts]
        self.d.line(q, fill=col, width=max(1, int(w * PX)), joint="curve")
        if metal:
            self.m.line(q, fill=255, width=max(1, int(w * PX)))

    def rect(self, x, y, w, h, col, metal=False, r=0.0, outline=None, ow=0.0):
        a, b = self.p(x - w / 2, y + h / 2), self.p(x + w / 2, y - h / 2)
        self.d.rounded_rectangle([a, b], radius=r * PX, fill=col, outline=outline, width=int(ow * PX) if outline else 0)
        if metal:
            self.m.rounded_rectangle([a, b], radius=r * PX, fill=255)

    def circle(self, x, y, r, col, metal=False):
        a, b = self.p(x - r, y + r), self.p(x + r, y - r)
        self.d.ellipse([a, b], fill=col)
        if metal:
            self.m.ellipse([a, b], fill=255)

    def text(self, x, y, s, col, size, bold=False, anchor="mm", mono=False, cond=False, rot=0):
        if not s:
            return
        if not rot and not cond:
            self.d.text(self.p(x, y), s, fill=col, font=font(size, bold, mono), anchor=anchor)
            return
        f = font(size, bold, mono)          # condensed: drawn, then squeezed to 72 % of its width
        bb = self.d.textbbox((0, 0), s, font=f, anchor="lt")
        t = Image.new("RGBA", (bb[2] + 4, bb[3] + 4), (0, 0, 0, 0))
        ImageDraw.Draw(t).text((2, 2), s, fill=col, font=f, anchor="lt")
        if cond:
            t = t.resize((max(1, int(t.width * 0.72)), t.height), Image.LANCZOS)
        if rot:
            t = t.rotate(rot, expand=True)
        cx, cy = self.p(x, y)
        self.img.paste(t, (int(cx - t.width / 2), int(cy - t.height / 2)), t)

    def noise(self, amt=5, seed=1):
        rnd = random.Random(seed)
        n = Image.effect_noise(self.img.size, 18).filter(ImageFilter.GaussianBlur(1.2))
        self.img = Image.blend(self.img, Image.merge("RGB", (n, n, n)), amt / 100.0)
        self.d = ImageDraw.Draw(self.img)

    def pads(self, tin, ring=0.85, square_r=0.0):
        for n in range(1, 9):
            x, y = pin_xy(n)
            if n == 1:
                self.rect(x, y, ring * 2, ring * 2, tin, metal=True, r=square_r)
            else:
                self.circle(x, y, ring, tin, metal=True)
            self.circle(x, y, 0.42, (60, 60, 58))

    def save(self, name):
        self.img.save(os.path.join(OUT, name + ".png"))
        self.met.filter(ImageFilter.GaussianBlur(0.6)).save(os.path.join(OUT, name + "_metal.png"))


SILK = (238, 240, 236)
TIN = (196, 198, 200)
GOLD = (214, 172, 92)

# ---------------------------------------------------------------- the EMWaver RFID module, 75 x 28 mm, blue: a side board
# (Luís, 2026-12-05: "rfid goes on the header on the side"): a narrow neck (9.2 mm) carrying its 2x4 header at the +x end
# (pin 1 at +x) across the EMWaver board, then the body running along the header's 4-pin axis to -x, past the board's
# side edge (module x -17.5 mm): the electronics and the antenna coil out beside the board, where the card is tapped.
# Outline: hdr_modules.py rfid_outline() (the same numbers).
RX0, RX1, RY0, RY1 = -66.0, 9.0, -14.0, 14.0
NECK_X, NECK_Y = -21.0, 4.6
f = Face(RX0, RX1, RY0, RY1, (22, 66, 148))
CU = (40, 98, 186)          # copper under the mask
f.rect(-31.0, 0.0, 18.0, 26.0, (30, 80, 166), r=1.0)          # the ground pour round the electronics
# the antenna coil: four turns out at the far end, its two ends leaving toward the matching network
CX0, CX1 = -65.0, -39.0
for k in range(4):
    o = k * 1.05
    f.d.rounded_rectangle([f.p(CX0 + o, RY1 - 1.0 - o), f.p(CX1 - o, RY0 + 1.0 + o)], radius=(3.2 - k * 0.7) * PX,
                          outline=CU, width=int(0.62 * PX))
f.rect(CX1 - 1.6, 0.0, 4.4, 3.4, (22, 66, 148))               # the coil's gap, where its two ends leave
for s in (-1, 1):
    f.line([(CX1 - 3.2, s * 1.1), (-35.6, s * 1.1), (-35.6, s * 4.2)], CU, 0.5)
# traces from the header along the neck to the chip
for k, n in enumerate((3, 4, 5, 6, 7, 8)):
    x, y = (1.5 - (n - 1) // 2) * P, P / 2 if n % 2 else -P / 2
    yk = -2.0 + k * 0.8
    f.line([(x, y), (x - 1.2, yk * 0.5 + y * 0.5), (-6.6, yk), (-23.4, yk)], CU, 0.30)
f.line([(3.81, 1.27), (5.0, 3.6), (-24.0, 3.6), (-24.0, 2.6)], CU, 0.45)          # GND, 3V3 along the neck's edges
f.line([(3.81, -1.27), (5.0, -3.6), (-24.0, -3.6), (-24.0, -2.6)], CU, 0.45)
f.line([(3.81, -1.27), (7.3, -1.27)], CU, 0.35)                                   # to the PWR LED
for x, y in ((-24.0, -7.0), (-29.0, -7.4), (-32.0, 0.0), (-22.2, 12.6), (-37.4, 10.6), (-37.4, -10.6), (-12.0, 0.0), (-17.0, 0.0)):
    f.circle(x, y, 0.42, TIN, metal=True)
    f.circle(x, y, 0.18, (40, 40, 40))
# footprints (the 3D parts sit on them: hdr_modules.py, the same numbers)
foot = [  # x, y, w, h (mm) of each part's pad area
    (-27.0, 0.0, 6.0, 6.0),            # U1 MFRC522, QFN32 5x5
    (-27.0, 8.0, 3.6, 2.9),            # Y1 27.12 MHz, 3225
    (-34.0, 4.2, 2.4, 1.4), (-34.0, -4.2, 2.4, 1.4),       # L1, L2 0805
    (-36.6, 7.4, 1.9, 1.0), (-36.6, -7.4, 1.9, 1.0),       # C matching
    (-23.4, 6.0, 1.9, 1.0), (-23.4, -6.0, 1.9, 1.0), (-31.2, 5.0, 1.9, 1.0), (-31.2, -5.0, 1.9, 1.0), (-27.0, -5.0, 1.9, 1.0),
    (-23.4, 10.6, 1.0, 1.9), (-30.0, -10.4, 1.0, 1.9),
    (7.3, -2.2, 1.0, 1.9),                                 # D1 PWR
    (-27.0, -10.4, 1.9, 1.0),                              # R1
]
for x, y, w, h in foot:
    f.rect(x, y, w, h, TIN, metal=True, r=0.15)
    f.rect(x, y, w * (0.55 if w > h else 1.0), h * (0.55 if h >= w else 1.0), (22, 66, 148))
f.rect(-27.0, 0.0, 6.0, 6.0, TIN, metal=True)
f.rect(-27.0, 0.0, 4.7, 4.7, (22, 66, 148))
f.rect(-27.0, 0.0, 3.2, 3.2, TIN, metal=True)
# header: pads, its outline, pin names, pin 1's mark
f.pads(TIN, square_r=0.12)
f.d.rectangle([f.p(-5.3, 2.55), f.p(5.3, -2.55)], outline=SILK, width=int(0.16 * PX))
for n, nm in zip(range(1, 9), ["GND", "3V3", "RST", "SDA", "SCK", "MOSI", "MISO", "IRQ"]):
    x, y = pin_xy(n)
    f.text(x, 3.05 if n % 2 else -3.05, nm, SILK, 0.7, bold=True, cond=True)
f.d.polygon([f.p(5.75, 1.27), f.p(6.45, 1.75), f.p(6.45, 0.79)], fill=SILK)
f.text(7.4, 1.27, "1", SILK, 0.9, bold=True)
f.text(7.3, -3.85, "PWR", SILK, 0.55, bold=True)
# silkscreen: part outlines and names, the module's name in the coil
for x, y, w, h, nm, dx, dy in ((-27.0, 0.0, 6.6, 6.6, "U1", 4.4, 3.3), (-27.0, 8.0, 4.2, 3.5, "Y1", 3.2, 0),
                               (-34.0, 4.2, 3.0, 1.9, "L1", 0, 1.45), (-34.0, -4.2, 3.0, 1.9, "L2", 0, -1.45)):
    f.d.rectangle([f.p(x - w / 2, y + h / 2), f.p(x + w / 2, y - h / 2)], outline=SILK, width=int(0.13 * PX))
    f.text(x + dx, y + dy, nm, SILK, 0.75, bold=True)
f.d.ellipse([f.p(-30.1 - 0.25, 3.0 + 0.25), f.p(-30.1 + 0.25, 3.0 - 0.25)], fill=SILK)        # U1's pin 1
TXC = (CX0 + CX1) / 2
f.text(TXC, 2.4, "EMWaver RFID", SILK, 2.1, bold=True)
f.text(TXC, -1.3, "13.56 MHz  ·  ISO 14443A", SILK, 1.0)
f.text(TXC, -6.4, "rev 1.1", SILK, 0.8)
for x, y in ((-23.6, -11.6),):        # mounting hole
    f.circle(x, y, 1.45, TIN, metal=True)
    f.circle(x, y, 0.95, (12, 12, 14))
f.noise(4, 2)
f.save("rfid_mod")

# ---------------------------------------------------------------- the nRF24L01+ module, 15.2 x 29 mm, black (as Luís's
# own module, IMG_0186/0179/0183): black mask, gold (ENIG) pads and the exposed gold antenna meander, white silk; the
# 16 MHz HC-49 crystal through-hole along the module beside the header (its two pads at y -8.3 +- 2.44)
NX0, NX1, NY0, NY1 = -7.6, 7.6, -25.4, 3.6
MASK = (17, 17, 19)
g = Face(NX0, NX1, NY0, NY1, MASK)
CUG = (34, 34, 37)          # copper under the black mask: barely lighter
g.rect(0, -6.5, 14.4, 15.6, (24, 24, 27), r=0.6)                         # ground pour
# the PCB antenna: a meander at the far end (exposed in the real thing: a lighter, tinned trace)
pts = [(5.9, -15.0), (5.9, -17.6)]
xs = [5.9, 3.9, 1.9, -0.1, -2.1, -4.1, -6.1]
for k in range(len(xs) - 1):
    y = -24.4 if k % 2 == 0 else -17.6
    pts += [(xs[k], y), (xs[k + 1], y)]
pts += [(xs[-1], -17.6 if len(xs) % 2 == 0 else -24.4)]
g.line(pts, GOLD, 0.62, metal=True)
g.line([(5.9, -15.0), (3.0, -13.8), (1.2, -12.6)], GOLD, 0.5, metal=True)
g.text(0.0, -26.0, "", (0, 0, 0), 1)
# the chip, the crystal, the passives' pads
g.rect(0.6, -9.6, 4.8, 4.8, TIN, metal=True)
g.rect(0.6, -9.6, 3.7, 3.7, MASK)
g.rect(0.6, -9.6, 2.4, 2.4, TIN, metal=True)
g.d.rounded_rectangle([g.p(-5.9, -3.7), g.p(-2.1, -12.9)], radius=1.6 * PX, outline=SILK, width=int(0.12 * PX))   # Y1 outline
for y in (-8.3 + 2.44, -8.3 - 2.44):
    g.circle(-4.0, y, 0.75, GOLD, metal=True)
for x, y, w, h in ((3.9, -6.4, 0.6, 1.3), (3.9, -8.4, 0.6, 1.3), (4.6, -11.4, 1.3, 0.6), (3.6, -12.8, 1.3, 0.6),
                   (-1.6, -12.9, 1.3, 0.6), (-3.0, -14.2, 1.3, 0.6), (-1.2, -15.4, 1.3, 0.6), (1.8, -5.4, 1.3, 0.6),
                   (-0.6, -5.4, 1.3, 0.6), (5.8, -3.6, 0.6, 1.3), (5.8, -9.8, 0.6, 1.3), (-6.2, -10.6, 0.6, 1.3)):
    g.rect(x, y, w, h, TIN, metal=True)
for x in (-3.81, -1.27, 1.27, 3.81):
    g.line([(x, -1.27), (x, -2.8), (0.6 + x * 0.3, -4.6)], CUG, 0.28)
g.line([(3.81, 1.27), (6.3, 1.27), (6.3, -6.0)], CUG, 0.4)
for x, y in ((-5.6, -14.2), (5.0, -13.9), (-5.6, -2.6), (2.4, -14.6)):
    g.circle(x, y, 0.36, TIN, metal=True)
    g.circle(x, y, 0.15, (30, 30, 30))
g.pads(GOLD, ring=0.8, square_r=0.1)
for n, nm in zip(range(1, 9), ["GND", "VCC", "CE", "CSN", "SCK", "MOSI", "MISO", "IRQ"]):
    x, y = pin_xy(n)
    g.text(x, 2.85 if n % 2 else -2.75, nm, SILK, 0.62, bold=True, cond=True)
g.d.rectangle([g.p(-5.2, 2.3), g.p(5.2, -2.3)], outline=SILK, width=int(0.12 * PX))
g.text(6.4, 1.27, "1", SILK, 0.8, bold=True)
g.noise(4, 3)
g.save("nrf_mod")

# ---------------------------------------------------------------- the card, 85.6 x 54 mm: a plain access card, no brand
W, H = 85.6, 54.0
img = Image.new("RGB", (int(W * PX / 2), int(H * PX / 2)), (18, 34, 64))
d = ImageDraw.Draw(img)
S = PX / 2
for k in range(9):
    y0 = 31 + k * 2.2
    pts = [(x * S, (y0 + 3.2 * math.sin(x / 12.5 + k * 0.45)) * S) for x in [i * 0.5 for i in range(int(W * 2) + 1)]]
    d.line(pts, fill=(34 + k * 3, 62 + k * 3, 112 + k * 2), width=int(0.45 * S))
cx, cy = 74.0, 11.0                    # the contactless mark: three arcs
for k, r in enumerate((2.2, 3.8, 5.4)):
    d.arc([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S], -50, 50, fill=(226, 232, 242), width=int(0.6 * S))
d.text((6 * S, 8 * S), "ACCESS", fill=(232, 238, 246), font=ImageFont.truetype(F + "DejaVuSans-Bold.ttf", int(4.4 * S)), anchor="lt")
d.text((6 * S, 14.5 * S), "13.56 MHz", fill=(150, 170, 200), font=ImageFont.truetype(F + "DejaVuSansMono.ttf", int(2.2 * S)), anchor="lt")
d.text((6 * S, (H - 6) * S), "No. 0417", fill=(200, 210, 226), font=ImageFont.truetype(F + "DejaVuSansMono.ttf", int(2.4 * S)), anchor="lb")
img.save(os.path.join(OUT, "card.png"))

# the EMWaver board: tex_link.py's outline, photo texture, parts and case, into the same folder
subprocess.run([sys.executable, os.path.join(HERE, "tex_link.py"), OUT, "--preview", os.path.join(os.path.dirname(OUT), "look", "preview-parts.png")],
               check=True)
print("textures ->", OUT, sorted(os.listdir(OUT)))
