# The two header modules and the card for the header films, exec'd by scene_hdr.py after scene_ir.py's build (it shares
# its globals: bpy, bmesh, math, Matrix, V, mat, bsdf, box, cyl, make, prism, rrect, empty, board, M, BOARD, A, ...).
# Board-local metres = tex_link.py's board frame (board.json): X = (18.11 - x_gerber) mm, Y = -y_gerber mm, Z up from
# the PCB's top face. A module's own frame is the board frame moved to CN1's centre: x across the header (pin 1 at
# +x), y along the module (the header end +y, toward the USB end; the nRF24's body over the board's far end and past
# it, -y; the RFID module is a side board instead: its body runs to -x, past the board's left side edge, rfid_outline),
# z up from the module PCB's bottom face. Pin n sits where CN1's socket n is (rfid_emw_bench.py cn1_pin: odd pins on
# the row toward the USB end, pins 1/2 at X = +3.31 mm), so pin 1 lands in socket 1 by construction. Textures:
# tex_hdr.py (the same layout in mm, the same pin formula).
import math as _m

P = 0.00254
CN1 = [p for p in BOARD["parts"] if p["ref"] == "CN1"][0]
CN1_H = CN1["h"]                     # 8.5 mm: PM254-2-04-S-8.5
SPACER = 0.0025                      # the male header's plastic body under the module
# the module PCB's bottom face over the board's top face when pressed home: 9.0 mm, measured on IMG_0179/0183 (the nRF
# 8.9 / 7.8 mm off the board, a 6.5 / 5.1 mm gap over the case's top at +2.7 mm), not CN1_H + SPACER (11 mm): the male
# header's body sinks 2 mm into CN1's top (both plain black: the join does not show)
SEAT_Z = 0.0090
PIN_DOWN = 0.0060                    # the male pins below the spacer (into the sockets)


def cn1_pin(n):
    c = (n - 1) // 2
    return ((1.5 - c) * P, P / 2 if n % 2 else -P / 2)        # relative to CN1's centre (= the module frame)


def tex_pcb(name, file, rough=(0.5, 0.24), coat=0.35):
    """a module's top face: colour from the image, metallic and roughness from its _metal mask (pads, tinned)"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    ct = nt.nodes.new("ShaderNodeTexImage")
    ct.image = bpy.data.images.load(os.path.join(A.tex, file + ".png"))
    ct.interpolation = "Cubic"
    mt = nt.nodes.new("ShaderNodeTexImage")
    mt.image = bpy.data.images.load(os.path.join(A.tex, file + "_metal.png"))
    mt.image.colorspace_settings.name = "Non-Color"
    rr = nt.nodes.new("ShaderNodeMapRange")
    rr.inputs["To Min"].default_value, rr.inputs["To Max"].default_value = rough
    nt.links.new(ct.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(mt.outputs["Color"], b.inputs["Metallic"])
    nt.links.new(mt.outputs["Color"], rr.inputs["Value"])
    nt.links.new(rr.outputs["Result"], b.inputs["Roughness"])
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.18
    return m


M.update({
    "hdr_plastic": mat("hdr_plastic", (0.016, 0.016, 0.018), rough=0.42, spec=0.5),
    "sock": mat("sock", (0.0015, 0.0015, 0.0015), rough=0.9),
    "gold": mat("gold", (0.86, 0.66, 0.32), rough=0.22, metal=1.0),
    "solder": mat("solder", (0.78, 0.78, 0.80), rough=0.18, metal=1.0),
    "rfid_edge": mat("rfid_edge", (0.06, 0.16, 0.34), rough=0.5),
    "nrf_edge": mat("nrf_edge", (0.016, 0.016, 0.018), rough=0.5),        # the black nRF24 (IMG_0186)
    "pcb_under": mat("pcb_under", (0.018, 0.018, 0.020), rough=0.55),
    "chip_m": mat("chip_m", (0.022, 0.022, 0.024), rough=0.45, coat=0.15),
    "cap_m": mat("cap_m", (0.42, 0.31, 0.19), rough=0.45),
    "res_m": mat("res_m", (0.02, 0.02, 0.02), rough=0.5),
    "ind_m": mat("ind_m", (0.05, 0.045, 0.04), rough=0.55),
    "xtal_m": mat("xtal_m", (0.60, 0.60, 0.62), rough=0.30, metal=1.0),
    "card_edge": mat("card_edge", (0.85, 0.86, 0.88), rough=0.4),
    "card_back": mat("card_back", (0.80, 0.82, 0.86), rough=0.35, coat=0.3),
})
MOD_LED = mat("mod_led", (0.6, 0.05, 0.03), rough=0.3, emit=(1.0, 0.06, 0.03), estr=0.0)

# ---------------------------------------------------------------- CN1 and U4 in plain black plastic (the photo projected
# down onto their sides drew vertical colour streaks), CN1's eight sockets on its top
for ref in ("CN1", "U4"):
    ob = bpy.data.objects.get("part_" + ref)
    if ob:
        ob.data.materials[0] = M["hdr_plastic"]
for n in range(1, 9):
    x, y = cn1_pin(n)
    box(f"cn1_sock{n}", (CN1["x"] + x, CN1["y"] + y, CN1_H - 0.00035), (0.0011, 0.0011, 0.0008), M["sock"], board)


def pcb_outline(x0, x1, y0, y1, r):
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    return [(cx + x, cy + y) for x, y in rrect(x1 - x0, y1 - y0, r, seg=6)]


def fillet(poly, r, seg=4):
    """a CCW polygon with each corner rounded (radius r, convex and concave alike)"""
    out = []
    n = len(poly)
    for i in range(n):
        p, a, b = V((*poly[i], 0)), V((*poly[i - 1], 0)), V((*poly[(i + 1) % n], 0))
        u, v = (a - p).normalized(), (b - p).normalized()
        th = math.acos(max(-1.0, min(1.0, u.dot(v))))
        d = r / math.tan(th / 2)
        c = p + (u + v).normalized() * (r / math.sin(th / 2))
        t1, t2 = p + u * d, p + v * d
        a1, a2 = math.atan2(t1.y - c.y, t1.x - c.x), math.atan2(t2.y - c.y, t2.x - c.x)
        da = (a2 - a1 + math.pi) % (2 * math.pi) - math.pi
        for k in range(seg + 1):
            ang = a1 + da * k / seg
            out.append((c.x + r * math.cos(ang), c.y + r * math.sin(ang)))
    return out


def rfid_outline():
    """the RFID side board (m, module frame): a 9.2 mm neck from the header end (+x) across the EMWaver board, then the
    28 mm body past the board's side edge (tex_hdr.py: NECK_X -21, NECK_Y 4.6, box -66..9 x -14..14 mm)"""
    x1, xn, x0, yn, yb = 0.009, -0.021, -0.066, 0.0046, 0.014
    return fillet([(x1, -yn), (x1, yn), (xn, yn), (xn, yb), (x0, yb), (x0, -yb), (xn, -yb), (xn, -yn)], 0.0008)


def module(name, kind):
    """the module under an empty at its seat (moved per frame); returns (root, PCB thickness, its box)"""
    root = empty(name + "_root", (CN1["x"], CN1["y"], SEAT_Z), board)
    root.rotation_mode = "QUATERNION"
    if kind == "rfid":     # a side board: the header at its +x end, the body and the coil out past the board's side (-x)
        x0, x1, y0, y1, th, tex, edge = -0.066, 0.009, -0.014, 0.014, 0.0016, "rfid_mod", M["rfid_edge"]
    else:
        x0, x1, y0, y1, th, tex, edge = -0.0076, 0.0076, -0.0254, 0.0036, 0.0010, "nrf_mod", M["nrf_edge"]
    top = tex_pcb(name + "_top", tex)
    prism(name + "_pcb", rfid_outline() if kind == "rfid" else pcb_outline(x0, x1, y0, y1, 0.0007), 0.0, th, top, edge, root,
          uvfn=lambda x, y: ((x - x0) / (x1 - x0), (y - y0) / (y1 - y0)), bot_mat=M["pcb_under"])
    # the male 2x4 header: its plastic body under the PCB, the pins down into CN1, a solder fillet on each top pad
    box(name + "_spacer", (0.0, 0.0, -SPACER / 2), (4 * P - 0.0002, 2 * P - 0.0002, SPACER), M["hdr_plastic"], root, bev=0.0002, seg=1)
    bm_p = bmesh.new()
    for n in range(1, 9):
        x, y = cn1_pin(n)
        z0, z1 = -SPACER - PIN_DOWN, th + 0.0009
        bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Translation((x, y, (z0 + z1) / 2)) @ Matrix.Diagonal((0.00064, 0.00064, z1 - z0, 1)))
        cyl(f"{name}_fillet{n}", (x, y, th + 0.0003), 0.00078, 0.0006, M["solder"], root, seg=20, r2=0.00036)
    make(name + "_pins", bm_p, M["gold"], root)
    parts = []
    if kind == "rfid":      # positions as tex_hdr.py's footprints (mm)
        parts = [("chip", -27.0, 0.0, 5.0, 5.0, 0.9, M["chip_m"]), ("xtal", -27.0, 8.0, 3.2, 2.5, 0.8, M["xtal_m"]),
                 ("ind", -34.0, 4.2, 2.0, 1.25, 0.9, M["ind_m"]), ("ind", -34.0, -4.2, 2.0, 1.25, 0.9, M["ind_m"])]
        for x, y in ((-36.6, 7.4), (-36.6, -7.4), (-23.4, 6.0), (-23.4, -6.0), (-31.2, 5.0), (-31.2, -5.0), (-27.0, -5.0)):
            parts.append(("cap", x, y, 1.6, 0.8, 0.8, M["cap_m"]))
        for x, y in ((-23.4, 10.6), (-30.0, -10.4)):
            parts.append(("cap", x, y, 0.8, 1.6, 0.8, M["cap_m"]))
        parts.append(("res", -27.0, -10.4, 1.6, 0.8, 0.5, M["res_m"]))
        parts.append(("led", 7.3, -2.2, 0.8, 1.6, 0.6, MOD_LED))
    else:
        # the 16 MHz HC-49 can lies along the module beside the header (9.2 x 3.8 x 3.1 mm, IMG_0179), leads through
        parts = [("chip", 0.6, -9.6, 4.0, 4.0, 0.85, M["chip_m"]), ("xtal", -4.0, -8.3, 3.8, 9.2, 3.1, M["xtal_m"])]
        for s in (-1, 1):
            cyl(f"{name}_xlead{s}", (-0.0040, -0.0083 + s * 0.00244, -0.0006), 0.00026, 0.0012, M["solder"], root, seg=12)
        for x, y, w, h in ((3.9, -6.4, 0.5, 1.0), (3.9, -8.4, 0.5, 1.0), (4.6, -11.4, 1.0, 0.5), (3.6, -12.8, 1.0, 0.5),
                           (-1.6, -12.9, 1.0, 0.5), (-3.0, -14.2, 1.0, 0.5), (-1.2, -15.4, 1.0, 0.5), (1.8, -5.4, 1.0, 0.5),
                           (-0.6, -5.4, 1.0, 0.5), (5.8, -3.6, 0.5, 1.0), (5.8, -9.8, 0.5, 1.0), (-6.2, -10.6, 0.5, 1.0)):
            parts.append(("cap", x, y, w, h, 0.5, M["cap_m"] if (x * 7 + y) % 2 > 1 else M["res_m"]))
    for k, (kd, x, y, w, h, z, mm) in enumerate(parts):
        c = (x * 0.001, y * 0.001, th + z * 0.0005)
        if kd == "xtal":
            box(f"{name}_xtal", c, (w * 0.001, h * 0.001, z * 0.001), mm, root, bev=min(w, z) * 0.00038, seg=4)
            box(f"{name}_xtal_base", (c[0], c[1], th + 0.00008), (w * 0.00104, h * 0.00104, 0.00016), M["chip_m"], root)
            continue
        box(f"{name}_{kd}{k}", c, (w * 0.001, h * 0.001, z * 0.001), mm, root, bev=min(w, h, z) * 0.00012, seg=1)
        if kd in ("cap", "res", "led", "ind"):       # tinned ends
            along_x = w >= h
            L = w if along_x else h
            for s in (-1, 1):
                ex = c[0] + (s * (L / 2 - L * 0.09) * 0.001 if along_x else 0)
                ey = c[1] + (0 if along_x else s * (L / 2 - L * 0.09) * 0.001)
                box(f"{name}_{kd}{k}_e{s}", (ex, ey, c[2]), ((L * 0.18 if along_x else w * 1.02) * 0.001, (h * 1.02 if along_x else L * 0.18) * 0.001,
                                                            z * 0.00102), M["solder"], root)
        if kd == "chip":                             # its pin-1 dimple
            cyl(f"{name}_dimple", (c[0] - w * 0.00032, c[1] + h * 0.00032, th + z * 0.001 + 0.00001), 0.00022, 0.00002, M["res_m"], root, seg=16)
    return root, th, (x0, x1, y0, y1)


# ---------------------------------------------------------------- the RFID film (Luís, 2026-12-05, after IMG_0186/0179/0183):
# a stock blue RC522 plugged by its straight 8-pin header into U4, the 1x8 right-angle female header on the board's side
# edge (sockets open to board -X). The module stands edge-on to the board: its PCB in the board's Y-Z plane just
# outside that edge, components facing the board (+X), the header row along Y, the PCB hanging 57 mm down -Z (away
# from the phone, past its bottom end). Stock order SDA SCK MOSI MISO IRQ GND RST 3.3V lands 3.3V on U4 pin 1
# (U4 pin n at Y = U4.y + (n - 4.5) * 2.54 mm: pin 1 the end away from the USB plug), RST 2, GND 3, IRQ 4, MISO 5,
# MOSI 6, SCK 7, SDA 8. The RC522's own frame (tex_rfid_emw.py rc522.png): x along its 60 mm (header end -x), y across
# (SDA +y), z its component side; the header line at x = -30 + 2.54 mm.
U4 = [p for p in BOARD["parts"] if p["ref"] == "U4"][0]
U4_FACE = U4["x"] - U4["l"] / 2                 # board X of U4's socket face (-16.99 mm)
U4_Z = U4["h"] / 2                               # the sockets' centre height
RC_T, RC_HX = 0.0016, -0.030 + P
RC_BASE = Matrix(((0, 0, 1), (0, 1, 0), (-1, 0, 0)))    # columns: RC x -> board -Z, RC y -> +Y, RC z -> +X


def u4_pin(n):
    return V((U4_FACE, U4["y"] + (n - 4.5) * P, U4_Z))


for n in range(1, 9):
    q = u4_pin(n)
    box(f"u4_sock{n}", (q.x + 0.00035, q.y, q.z), (0.0008, 0.0011, 0.0011), M["sock"], board)


def rc522(name):
    root = empty(name + "_root", (U4_FACE, U4["y"], U4_Z), board)
    root.rotation_mode = "QUATERNION"
    rc = empty(name + "_rc", (-(RC_T + SPACER), 0.0, RC_HX), root)
    rc.rotation_mode = "QUATERNION"
    rc.rotation_quaternion = RC_BASE.to_quaternion()
    top = mat(name + "_top", (0.5, 0.5, 0.5), rough=0.4, coat=0.35)
    ti = top.node_tree.nodes.new("ShaderNodeTexImage")
    ti.image = bpy.data.images.load(os.path.join(A.tex, "rc522.png"))
    ti.interpolation = "Cubic"
    top.node_tree.links.new(ti.outputs["Color"], bsdf(top).inputs["Base Color"])
    prism(name + "_pcb", rrect(0.060, 0.039, 0.0008, seg=6), 0.0, RC_T, top, M["rfid_edge"], rc,
          uvfn=lambda x, y: (x / 0.060 + 0.5, y / 0.039 + 0.5), bot_mat=M["rfid_edge"])
    box(name + "_chip", (-0.013, 0.0, RC_T + 0.00045), (0.005, 0.005, 0.0009), M["chip_m"], rc, bev=0.0001, seg=1)
    box(name + "_xtal", (-0.019, -0.011, RC_T + 0.0018), (0.0105, 0.0042, 0.0036), M["xtal_m"], rc, bev=0.0012, seg=4)
    for k, (x, y) in enumerate(((-0.008, 0.007), (-0.008, -0.007), (-0.018, 0.006), (-0.0205, 0.0115), (-0.011, 0.0125),
                                (-0.006, -0.012), (-0.004, 0.003), (-0.004, -0.003))):
        box(f"{name}_c{k}", (x, y, RC_T + 0.0003), (0.0016, 0.0008, 0.0006), M["cap_m"], rc)
    box(name + "_led", (-0.0225, -0.0165, RC_T + 0.0003), (0.0016, 0.0008, 0.0006), MOD_LED, rc)
    box(name + "_strip", (RC_HX, 0.0, RC_T + SPACER / 2), (P, 8 * P, SPACER), M["hdr_plastic"], rc, bev=0.0002, seg=1)
    bm_p = bmesh.new()
    for k in range(8):
        y = (3.5 - k) * P
        z0, z1 = -0.0008, RC_T + SPACER + 0.0060          # a stub out of the back, then into U4's socket
        bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Translation((RC_HX, y, (z0 + z1) / 2)) @ Matrix.Diagonal((0.00064, 0.00064, z1 - z0, 1)))
        cyl(f"{name}_fillet{k}", (RC_HX, y, -0.0003), 0.00078, 0.0006, M["solder"], rc, seg=20, r2=0.00036)
    make(name + "_pins", bm_p, M["gold"], rc)
    return root, RC_T, (-0.030, 0.030, -0.0195, 0.0195)


if FILM == "rfid":
    MOD_ROOT, MOD_TH, MOD_BOX = rc522("mod")
    SEAT = V((U4_FACE, U4["y"], U4_Z))
    PRESS = V((1.0, 0.0, 0.0))                  # pushed in along +X, into U4's side sockets
    MOD_C = SEAT + V((-(RC_T + SPACER), 0.0, 0.0)) + RC_BASE @ V((0.0 - RC_HX, 0.0, RC_T))     # its middle (board frame)
else:
    MOD_ROOT, MOD_TH, MOD_BOX = module("mod", FILM)
    SEAT = V((CN1["x"], CN1["y"], SEAT_Z))
    PRESS = V((0.0, 0.0, -1.0))
    MOD_C = SEAT + V(((MOD_BOX[0] + MOD_BOX[1]) / 2, (MOD_BOX[2] + MOD_BOX[3]) / 2, MOD_TH))     # its top face's centre (board frame)

# ---------------------------------------------------------------- the card (RFID film): ISO ID-1, front up
card_root = empty("card_root", (0, 0, 0), board)
card_root.rotation_mode = "QUATERNION"
CW_, CH_, CT_ = 0.0856, 0.054, 0.00076
card_top = mat("card_top", (0.5, 0.5, 0.5), rough=0.28, coat=0.6)
_ci = card_top.node_tree.nodes.new("ShaderNodeTexImage")
_ci.image = bpy.data.images.load(os.path.join(A.tex, "card.png"))
_ci.interpolation = "Cubic"
card_top.node_tree.links.new(_ci.outputs["Color"], bsdf(card_top).inputs["Base Color"])
prism("card", rrect(CW_, CH_, 0.00318, seg=8), -CT_ / 2, CT_ / 2, card_top, M["card_edge"], card_root,
      uvfn=lambda x, y: (x / CW_ + 0.5, y / CH_ + 0.5), bot_mat=M["card_back"])
# RFID: held flat to the RC522's outer face (board -X), 10 mm off it, over the coil, landscape and upright to a viewer
# on that side (card x -> board -Y, card y -> +Z, its front -> -X)
CARD_BASE = Matrix(((0, 0, -1), (-1, 0, 0), (0, 1, 0))).to_quaternion()
CARD_HOVER = SEAT + V((-(RC_T + SPACER) - 0.0100, 0.0, 0.0)) + RC_BASE @ V((0.0105 - RC_HX, 0.0, 0.0)) if FILM == "rfid" else V((0, 0, 0))
card_root.location = CARD_HOVER + V((-0.30, 0.0, 0.2))
card_root.hide_render = FILM != "rfid"
for o in card_root.children:
    o.hide_render = FILM != "rfid"


def _ease(x):
    x = min(1.0, max(0.0, x))
    return 0.5 - 0.5 * _m.cos(_m.pi * x)


def _ease_out(x):
    x = min(1.0, max(0.0, x))
    return 1 - (1 - x) ** 3


def _lin(t, a, b):
    return min(1.0, max(0.0, (t - a) / (b - a)))


def _quat(rx, ry, rz):
    from mathutils import Euler
    return Euler((rx, ry, rz), "XYZ").to_quaternion()


MOD_SIDE = -1.0 if FILM == "rfid" else 1.0             # the RFID side board comes in from the left (its body leading)
if FILM == "rfid":     # from the left and below, then pushed in along +X
    MOD_START = SEAT + V((-0.110, -0.020, -0.060))
    MOD_CTRL = SEAT + V((-0.045, -0.006, -0.012))
else:
    MOD_START = SEAT + V((0.125 * MOD_SIDE, -0.030, 0.060))  # off to the side, nearer the camera and up the screen
    MOD_CTRL = SEAT + V((0.045 * MOD_SIDE, -0.012, 0.030))
MOD_ABOVE = SEAT - PRESS * 0.0068                       # pins at the sockets, their tips 0.3 mm short


def module_pose(t):
    """(location, quaternion) of the module's root in the board frame at t: it comes in from the right on a curve,
    levels over CN1, then is pressed down until the spacer sits on the header"""
    f0, f1 = BEATS["fly"]
    p0, p1 = BEATS["press"]
    if t < p0:
        k = _ease(_lin(t, f0, f1))
        a = MOD_START.lerp(MOD_CTRL, k)
        b = MOD_CTRL.lerp(MOD_ABOVE, k)
        loc = a.lerp(b, k)
        r = 1 - _ease_out(_lin(t, f0, f1 - 0.1))
        return loc, _quat(math.radians(18) * r, math.radians(-28) * r * MOD_SIDE, math.radians(22) * r * MOD_SIDE)
    k = _ease(_lin(t, p0, p1))
    return MOD_ABOVE.lerp(SEAT, k), _quat(0, 0, 0)


CARD_START = CARD_HOVER + V((-0.13, -0.03, -0.07))


CARD_GONE = CARD_HOVER + V((-0.16, -0.04, -0.08))


def card_shown(t):
    return FILM == "rfid" and BEATS["cardIn"][0] <= t <= BEATS["cardOut"][1]


def card_pose(t):
    """the card comes in from the left over the antenna, is held there (a hand's small drift on it) through the read
    and the dump, then leaves to the left"""
    if FILM != "rfid":
        return CARD_START, _quat(0, 0, 0)
    c0, c1 = BEATS["cardIn"]
    o0, o1 = BEATS["cardOut"]
    k = _ease_out(_lin(t, c0, c1))
    ko = _ease(_lin(t, o0, o1)) ** 1.4
    r = 1 - k + ko
    loc = CARD_START.lerp(CARD_HOVER, k).lerp(CARD_GONE, ko)
    h = _ease(_lin(t, c0 + 0.6, c1 + 0.8))
    loc = loc + V((0.0012 * math.sin(t * 1.3), 0.0010 * math.sin(t * 0.9 + 1.0), 0.0012 * math.sin(t * 1.7 + 0.4))) * h
    rot = _quat(math.radians(-14) * r + math.radians(1.2) * h * math.sin(t * 1.1),
                math.radians(24) * r + math.radians(1.0) * h * math.sin(t * 0.8 + 2.0),
                math.radians(-16) * r + math.radians(3.0))
    return loc, CARD_BASE @ rot
