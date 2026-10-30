#!/usr/bin/env python3
"""Textures for the RFID film, drawn with PIL (Blender's Python has no PIL, so they are made here and uploaded).
   python3 scripts/media/blender/tex_rfid.py   -> .vidwork/blender-rfid/tex/{breadboard,rc522,card1,card2}.png
Sizes are in mm × PX px/mm, so UVs map 1:1 onto the boxes scene_rfid.py builds."""
import os, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
OUT = os.path.join(ROOT, ".vidwork/blender-rfid/tex")
os.makedirs(OUT, exist_ok=True)
PX = 24
F = "/usr/share/fonts/truetype/dejavu/"


def font(size_mm, bold=False, mono=False):
    name = "DejaVuSansMono" if mono else "DejaVuSans"
    return ImageFont.truetype(F + name + ("-Bold" if bold else "") + ".ttf", int(size_mm * PX))


def mm(x):
    return int(round(x * PX))


# ---------------------------------------------------------------- breadboard, 82.5 x 54.5 mm, top face
# columns along x at 2.54 mm, rows a-e / f-j along y; rails top and bottom. Coordinates: mm from the centre.
W, H = 82.5, 54.5
img = Image.new("RGB", (mm(W), mm(H)), (226, 224, 216))
d = ImageDraw.Draw(img)
cx, cy = W / 2, H / 2


def hole(x, y):
    s = 0.95
    d.rectangle([mm(cx + x - s / 2), mm(cy - y - s / 2), mm(cx + x + s / 2), mm(cy - y + s / 2)], fill=(40, 40, 42))


cols = 30
x0 = -(cols - 1) / 2 * 2.54
rows = {"a": -6.5, "b": -5.5, "c": -4.5, "d": -3.5, "e": -2.5, "f": 2.5, "g": 3.5, "h": 4.5, "i": 5.5, "j": 6.5}
for i in range(cols):
    for r, ry in rows.items():
        hole(x0 + i * 2.54, ry * 2.54)
# centre channel
d.rectangle([0, mm(cy - 1.2), mm(W), mm(cy + 1.2)], fill=(205, 203, 195))
# power rails: two lines of holes each side, red and blue stripes
for sgn in (-1, 1):
    for k, ry in enumerate((9.6, 10.6)):
        for g in range(5):
            for j in range(5):
                hole(x0 + 1.27 + (g * 6 + j) * 2.54, sgn * ry * 2.54)
    yr, yb = sgn * 8.8 * 2.54, sgn * 11.4 * 2.54
    d.line([mm(3), mm(cy - yr), mm(W - 3), mm(cy - yr)], fill=(200, 40, 40) if sgn < 0 else (40, 70, 190), width=mm(0.35))
    d.line([mm(3), mm(cy - yb), mm(W - 3), mm(cy - yb)], fill=(40, 70, 190) if sgn < 0 else (200, 40, 40), width=mm(0.35))
f = font(1.2)
for r, ry in rows.items():
    for xx in (x0 - 2.2, -x0 + 2.2):
        d.text((mm(cx + xx), mm(cy - ry * 2.54)), r, fill=(120, 118, 112), font=f, anchor="mm")
for i in range(0, cols, 5):
    for yy in (-7.7, 7.7):
        d.text((mm(cx + x0 + i * 2.54), mm(cy - yy * 2.54)), str(i + 1), fill=(120, 118, 112), font=f, anchor="mm")
img.save(os.path.join(OUT, "breadboard.png"))

# ---------------------------------------------------------------- RC522 module, 60 x 39 mm, top face
# local x along the 60 mm axis (header at x = -30 end), y across; image left = header end.
W, H = 60.0, 39.0
img = Image.new("RGB", (mm(W), mm(H)), (22, 70, 150))
d = ImageDraw.Draw(img)
# antenna coil: four rounded turns on the far part of the board
for k in range(4):
    o = 2.2 + k * 1.1
    d.rounded_rectangle([mm(21 + o), mm(o), mm(W - o), mm(H - o)], radius=mm(4 - k * 0.6), outline=(48, 110, 196), width=mm(0.55))
# traces from the coil to the chip, and a few others
for y in (16.5, 22.5):
    d.line([mm(10), mm(y), mm(23.2), mm(y)], fill=(48, 110, 196), width=mm(0.4))
d.line([mm(5), mm(8), mm(14), mm(8), mm(16), mm(12)], fill=(48, 110, 196), width=mm(0.35))
d.line([mm(5), mm(31), mm(14), mm(31), mm(16), mm(27)], fill=(48, 110, 196), width=mm(0.35))
# header pads + labels at the header end
names = ["SDA", "SCK", "MOSI", "MISO", "IRQ", "GND", "RST", "3.3V"]
f = font(1.25, bold=True)
for k, nm in enumerate(names):
    y = H / 2 + (k - 3.5) * 2.54
    d.ellipse([mm(2.54 - 0.9), mm(y - 0.9), mm(2.54 + 0.9), mm(y + 0.9)], fill=(205, 205, 210))
    d.text((mm(5.0), mm(y)), nm, fill=(235, 238, 245), font=f, anchor="lm")
f = font(2.4, bold=True)
d.text((mm(40.5), mm(H / 2)), "RFID-RC522", fill=(235, 238, 245), font=f, anchor="mm")
# mounting holes
for x, y in ((3.2, 3.2), (3.2, H - 3.2), (W - 3.2, 3.2), (W - 3.2, H - 3.2)):
    d.ellipse([mm(x - 1.6), mm(y - 1.6), mm(x + 1.6), mm(y + 1.6)], fill=(190, 190, 195))
    d.ellipse([mm(x - 1.1), mm(y - 1.1), mm(x + 1.1), mm(y + 1.1)], fill=(18, 18, 20))
img.save(os.path.join(OUT, "rc522.png"))


# ---------------------------------------------------------------- cards, 85.6 x 54 mm (ISO ID-1), front face
def card(name, bg, ink, title, sub, stripe=None):
    W, H = 85.6, 54.0
    img = Image.new("RGB", (mm(W), mm(H)), bg)
    d = ImageDraw.Draw(img)
    if stripe:
        for k in range(7):    # soft waves
            y0 = 30 + k * 2.4
            pts = [(mm(x), mm(y0 + 3.5 * math.sin(x / 13 + k * 0.5))) for x in [i * 0.5 for i in range(int(W * 2) + 1)]]
            d.line(pts, fill=stripe, width=mm(0.5))
    d.text((mm(6), mm(8)), title, fill=ink, font=font(4.6, bold=True), anchor="lt")
    d.text((mm(6), mm(H - 7)), sub, fill=ink, font=font(2.4, mono=True), anchor="lb")
    img.save(os.path.join(OUT, name))


card("card1.png", (16, 34, 70), (232, 238, 246), "MIFARE 1K", "13.56 MHz", stripe=(36, 70, 128))
card("card2.png", (238, 238, 234), (150, 150, 150), "", "blank · UID writable")
print("textures ->", OUT, sorted(os.listdir(OUT)))
