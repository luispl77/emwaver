# The RFID bench for the EMWaver cut, exec'd by scene_rfid_emw.py after the laptop is built (shares its globals):
# a half breadboard with the RC522 standing in it by its 8-pin header (row f, the module flat over the front half and
# past the breadboard's front edge), the EMWaver board in its clear case lying on the desk to the breadboard's right
# (+x, toward the laptop), seven male-to-male jumpers from the breadboard's row i to the board's 2x4 header CN1 that
# draw themselves in (rfid_emw.json wires / wireRule), and the two cards. Bench-local metres; the bench is the empty
# `bench` at CPOS, yawed CANG. Board-local = tex_link.py's board frame (board.json): X = (18.11 - x_gerber) mm,
# Y = -y_gerber mm, Z up from the PCB's top face; the board lies unrotated in the bench (its X along the bench's x).
import struct

CANG = math.radians(14)
CPOS = Vector((-0.375, -0.060, 0.0))       # the breadboard's centre on the desk, left of the laptop
BBH = 0.0085                               # breadboard height
BB_L, BB_W = 0.0825, 0.0545
P = 0.00254
bench = empty("bench", CPOS)
bench.rotation_euler = (0, 0, CANG)
TEX = A.tex
BOARD = json.load(open(os.path.join(TEX, "board.json")))
if BOARD.get("device") != "link":
    raise SystemExit(f"{TEX}/board.json is not the EMWaver board: make --tex with tex_rfid_emw.py")


def bsdf(m):
    return m.node_tree.nodes["Principled BSDF"]


M.update({
    "pcb_edge": mat("pcb_edge", (0.03, 0.032, 0.03), rough=0.6),
    "white": mat("white", (0.85, 0.85, 0.82), rough=0.4),
    "knob": mat("knob", (0.02, 0.02, 0.02), rough=0.5),
    "ant": mat("ant", (0.035, 0.035, 0.038), rough=0.55),
    "ind": mat("ind", (0.06, 0.05, 0.045), rough=0.5),
    "port_hole": mat("port_hole", (0.002, 0.002, 0.002), rough=0.7),
    "hdr": mat("hdr", (0.018, 0.018, 0.02), rough=0.55),
    "hole": mat("hole", (0.0015, 0.0015, 0.0015), rough=0.9),
    "steel2": mat("steel2", (0.42, 0.42, 0.44), rough=0.42, metal=1.0),
})


def tex_mat(name, file, rough=0.5, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    t = m.node_tree.nodes.new("ShaderNodeTexImage")
    t.image = bpy.data.images.load(os.path.join(TEX, file))
    t.interpolation = "Cubic"
    m.node_tree.links.new(t.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    return m


def prism(name, outline, z0, z1, top_mat, side_mat, parent, uvbox=None, loc=(0, 0, 0), rot_z=0.0, uvfn=None):
    """extrude a 2D outline from z0 to z1; the top face gets top_mat with UVs over uvbox (x0, y0, w, h) or uvfn(x, y)"""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    lo = [bm.verts.new((x, y, z0)) for x, y in outline]
    hi = [bm.verts.new((x, y, z1)) for x, y in outline]
    top = bm.faces.new(hi)
    bot = bm.faces.new(list(reversed(lo)))
    n = len(outline)
    for i in range(n):
        f = bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
        f.material_index = 1
    bot.material_index = 1
    top.material_index = 0
    for l in top.loops:
        if uvfn:
            l[uv].uv = uvfn(l.vert.co.x, l.vert.co.y)
        else:
            x0, y0, w, h = uvbox
            l[uv].uv = ((l.vert.co.x - x0) / w, (l.vert.co.y - y0) / h)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.append(top_mat)
    me.materials.append(side_mat)
    ob.location = loc
    ob.rotation_euler = (0, 0, rot_z)
    if parent:
        ob.parent = parent
    return ob


def rrect(w, h, r, seg=6):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


# ---- breadboard (tex_rfid_emw.py's layout: 30 columns at x = (i - 14.5) pitches, rows a-e / f-j at y = -+1.5..5.5 pitches)
ROWY = {r: k * P for r, k in zip("abcdefghij", (-5.5, -4.5, -3.5, -2.5, -1.5, 1.5, 2.5, 3.5, 4.5, 5.5))}


def colx(i):
    return (i - 14.5) * P


bb_side = mat("bb_side", (0.78, 0.77, 0.73), rough=0.5)
prism("breadboard", rrect(BB_L, BB_W, 0.0012), 0.0, BBH, tex_mat("bb_top", "breadboard.png", rough=0.55), bb_side, bench,
      (-BB_L / 2, -BB_W / 2, BB_L, BB_W))

# ---- RC522: flat, components up, its straight 8-pin header pushed down into row f (columns 13..20, SDA at 20, 3.3V at 13);
# the module lies over the breadboard's front half and 26 mm past its front edge (the antenna end, where the cards go)
RC_NAMES = ["SDA", "SCK", "MOSI", "MISO", "IRQ", "GND", "RST", "3.3V"]
RC_COL = {nm: 20 - k for k, nm in enumerate(RC_NAMES)}
SPACER = 0.0025                            # the header's plastic strip between the breadboard and the module
RCT = 0.0016
HX = -0.030 + P                            # the header's line, module-local x
RXc = colx(16.5)                           # the module's centre line across (bench x): its pins land on columns 13..20
RYo = ROWY["f"] + HX                       # module-local x -> bench -y (yaw -90): the header over row f
rc = empty("rc522", (RXc, RYo, BBH + SPACER))
rc.parent = bench
rc.rotation_euler = (0, 0, math.radians(-90))
prism("rc_pcb", rrect(0.060, 0.039, 0.0008), 0.0, RCT, tex_mat("rc_top", "rc522.png", rough=0.4, coat=0.35),
      mat("rc_edge", (0.05, 0.16, 0.38), rough=0.5), rc, (-0.030, -0.0195, 0.060, 0.039))
box("rc_chip", (-0.013, 0.0, RCT + 0.00045), (0.005, 0.005, 0.0009), M["chip"], rc, bevel=0.0001, seg=1)
text("rc_chip_t", "MFRC522", (-0.013, 0.0, RCT + 0.00091), 0.0007, M["mark"], rc, rot_z=math.radians(90))
box("rc_xtal", (-0.019, -0.011, RCT + 0.0018), (0.0105, 0.0042, 0.0036), M["steel"], rc, bevel=0.0012, seg=4)
for x, y in ((-0.008, 0.007), (-0.008, -0.007), (-0.018, 0.006), (-0.0205, 0.0115), (-0.011, 0.0125), (-0.006, -0.012)):
    box("rc_c", (x, y, RCT + 0.0003), (0.0016, 0.0008, 0.0006), M["cap"], rc)
box("rc_strip", (HX, 0, -SPACER / 2), (P, 8 * P, SPACER), M["plastic"], rc, bevel=0.0002, seg=1)
bm_p, bm_s = bmesh.new(), bmesh.new()
for k in range(8):
    y = (3.5 - k) * P
    z0, z1 = -SPACER - 0.0060, RCT + 0.0006        # the pin: into the breadboard below, a stub through the module above
    bm_box(bm_p, (HX, y, (z0 + z1) / 2), (0.00064, 0.00064, z1 - z0))
    bm_cyl(bm_s, (HX, y, RCT), 0.00085, 0.00035, 0.0008, seg=12)
make("rc_pins", bm_p, M["gold"], rc)
make("rc_solder", bm_s, M["tin"], rc, smooth=True)

# ---- the EMWaver board in its clear case, lying on the desk right of the breadboard, its header near the jumpers' row
U = BOARD["uv"]


def board_uv(x, y):
    return ((U["CX"] - x / U["K"] - U["MINX"]) / (U["MAXX"] - U["MINX"]), 1 - (U["YE"] + y / U["K"] - U["MINY"]) / (U["MAXY"] - U["MINY"]))


CASE_M = Matrix(BOARD["case"]["matrix"])
raw = open(os.path.join(TEX, BOARD["case"]["stl"]), "rb").read()
NT = struct.unpack("<I", raw[80:84])[0]
CASE_TRIS = [struct.unpack("<9f", raw[96 + 50 * i:132 + 50 * i]) for i in range(NT)]
CASE_ZMIN = min((CASE_M @ Vector(v[k:k + 3])).z for v in CASE_TRIS for k in (0, 3, 6))    # the case's rim on the desk
BX, BY = 0.070, 0.046
board = empty("board", (BX, BY, -CASE_ZMIN))
board.parent = bench
TH = BOARD["thickness"]

pcb = bpy.data.materials.new("pcb_emw")
pcb.use_nodes = True
nt = pcb.node_tree
pb_ = nt.nodes["Principled BSDF"]
ct = nt.nodes.new("ShaderNodeTexImage")
ct.image = bpy.data.images.load(os.path.join(TEX, "board_color.png"))
mt = nt.nodes.new("ShaderNodeTexImage")
mt.image = bpy.data.images.load(os.path.join(TEX, "board_metal.png"))
mt.image.colorspace_settings.name = "Non-Color"
rough = nt.nodes.new("ShaderNodeMapRange")
rough.inputs["To Min"].default_value = 0.42
rough.inputs["To Max"].default_value = 0.22
nt.links.new(ct.outputs["Color"], pb_.inputs["Base Color"])
nt.links.new(mt.outputs["Color"], pb_.inputs["Metallic"])
nt.links.new(mt.outputs["Color"], rough.inputs["Value"])
nt.links.new(rough.outputs["Result"], pb_.inputs["Roughness"])
pb_.inputs["Coat Weight"].default_value = 0.25
pb_.inputs["Coat Roughness"].default_value = 0.25
prism("pcb", [tuple(p) for p in BOARD["outline"]], -TH, 0.0, pcb, M["pcb_edge"], board, uvfn=board_uv)


def photo_mat(name, rough, metal=0.0, coat=0.0):
    """a part's colour from the photo straight above it (as scene_ir.py's Link parts)"""
    m = mat(name, (0.5, 0.5, 0.5), rough=rough, metal=metal, coat=coat)
    tc = m.node_tree.nodes.new("ShaderNodeTexCoord")
    tc.object = board
    mp = m.node_tree.nodes.new("ShaderNodeMapping")
    RX_, RY_ = U["MAXX"] - U["MINX"], U["MAXY"] - U["MINY"]
    mp.inputs["Scale"].default_value = (-1 / (U["K"] * RX_), -1 / (U["K"] * RY_), 0.0)
    mp.inputs["Location"].default_value = ((U["CX"] - U["MINX"]) / RX_, (U["MAXY"] - U["YE"]) / RY_, 0.0)
    im = m.node_tree.nodes.new("ShaderNodeTexImage")
    im.image = ct.image
    im.extension = "EXTEND"
    m.node_tree.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    m.node_tree.links.new(mp.outputs["Vector"], im.inputs["Vector"])
    m.node_tree.links.new(im.outputs["Color"], bsdf(m).inputs["Base Color"])
    return m


KIND = {"cap": M["cap"], "res": M["chip"], "ind": M["ind"], "sot": M["chip"], "qfn": M["chip"], "xtal": M["steel2"],
        "sw": M["steel2"], "ant": M["ant"], "irrx": M["steel2"], "irled": M["white"], "led": None}
KIND.update({"e07pcb": photo_mat("link_e07pcb", 0.45), "e07": photo_mat("link_can", 0.3, metal=0.3),
             "ant": photo_mat("link_ant", 0.4, coat=0.3), "hdrh": photo_mat("link_hdrh", 0.55),
             "usbc": photo_mat("link_usbc", 0.28, metal=0.8), "sw": photo_mat("link_sw", 0.3, metal=0.7),
             "irrx": photo_mat("link_irrx", 0.35), "irled": photo_mat("link_irled", 0.2, coat=0.6),
             "sot": photo_mat("link_sot", 0.5), "qfn": photo_mat("link_qfn", 0.5), "res": photo_mat("link_res", 0.5)})
led_mats = {}
for p in BOARD["parts"]:
    k = p["kind"]
    c = (p["x"], p["y"], p["h"] / 2)
    if k == "hdr":                         # CN1 is built below with its eight sockets where the Gerber puts them
        CN1 = p
        continue
    if k == "led":
        m = mat("led_" + p["ref"], (0.9, 0.9, 0.85), rough=0.3, emit=(0.85, 0.92, 1.0), estr=0.0)
        led_mats[p["ref"]] = m
        box("part_" + p["ref"], c, (p["l"], p["w"], p["h"]), m, board, bevel=0.00008, seg=1, rot_z=p["rot"])
        continue
    box("part_" + p["ref"], c, (p["l"], p["w"], p["h"]), KIND[k], board, bevel=min(p["l"], p["w"], p["h"]) * 0.12, seg=1, rot_z=p["rot"])
    if k == "irled":
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.0013, matrix=Matrix.Translation((p["x"], p["y"], p["h"])))
        make("irled_dome", bm, mat("irled_lens", (0.10, 0.06, 0.16), rough=0.05, coat=1.0, spec=0.8), board, smooth=True)
    if k == "sw":
        box("sw_knob", (p["x"] - 0.0022, p["y"], p["h"] * 0.55), (0.0014, 0.0016, 0.0011), M["knob"], board, bevel=0.0002)
    if k == "ant":
        ux, uy = math.cos(p["rot"]), math.sin(p["rot"])
        for s in (-1, 1):
            box(f"ant_end{s}", (p["x"] + s * ux * (p["l"] / 2 - 0.0008), p["y"] + s * uy * (p["l"] / 2 - 0.0008), p["h"] / 2),
                (0.0016, p["w"] * 1.02, p["h"] * 1.02), M["tin"], board, rot_z=p["rot"])
    if k == "usbc":                        # USB2, the edge receptacle the cable goes into: its mouth faces +X
        USB2 = p
        x1 = p["x"] + p["l"] / 2
        box("usb2_mouth", (x1 - 0.0005, p["y"], p["h"] / 2), (0.0012, 0.0080, 0.0024), M["port"], board, bevel=0.0009, seg=3)

# CN1: PM254-2-04-S-8.5, 2x4 female, 8.5 mm tall. Pick-and-place: centre (18.61, 35.0) mm, pad 1 at (14.8, 32.6) ->
# pin 1 is the column nearest the USB end... in board X: pins 1/2 at X = +3.31 mm, 7/8 at -4.31 mm; odd pins on the row
# toward the USB end (Y = -33.73 mm), even pins on the row toward the antenna (Y = -36.27 mm).
CN1_H = CN1["h"]


def cn1_pin(n):
    c = (n - 1) // 2
    return (CN1["x"] + (1.5 - c) * P, CN1["y"] + (P / 2 if n % 2 else -P / 2))


box("cn1", (CN1["x"], CN1["y"], CN1_H / 2), (4 * P, 2 * P, CN1_H), M["hdr"], board, bevel=0.0002, seg=1)
for n in range(1, 9):
    x, y = cn1_pin(n)
    box(f"cn1_hole{n}", (x, y, CN1_H - 0.0004), (0.0011, 0.0011, 0.0009), M["hole"], board)

# the face plug (the phone's USB-C plug, standing on the top face; here it just stands up, unused): as scene_ir.py's
RIG = BOARD["rig"]
PLX, PLY = RIG["plug"]
PL_W, PL_T = RIG["tongue"]
PL_TIP = RIG["collar"] + 0.0002 + 0.0066


def stadium_prism(name, w, h, z0, z1, material, parent, cx=PLX, cy=PLY):
    r = h / 2
    pts = [(cx + w / 2 - r + r * math.cos(a), cy + r * math.sin(a)) for a in [math.radians(-90 + 180 * k / 10) for k in range(11)]]
    pts += [(cx - w / 2 + r + r * math.cos(a), cy + r * math.sin(a)) for a in [math.radians(90 + 180 * k / 10) for k in range(11)]]
    bm = bmesh.new()
    lo = [bm.verts.new((x, y, z0)) for x, y in pts]
    hi = [bm.verts.new((x, y, z1)) for x, y in pts]
    bm.faces.new(lo)
    bm.faces.new(list(reversed(hi)))
    n = len(pts)
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = make(name, bm, material, parent, smooth=True)
    return ob


box("plug_flange", (PLX, PLY, 0.0002), (0.0108, 0.0044, 0.0004), M["steel2"], board)
stadium_prism("plug_body", 0.0092, 0.0032, 0.0, RIG["body"], M["steel2"], board)
stadium_prism("plug_tongue", PL_W, PL_T, RIG["body"] - 0.0002, PL_TIP, M["steel2"], board)
stadium_prism("plug_mouth", 0.0066, 0.0011, PL_TIP - 0.0002, PL_TIP + 0.00005, M["port_hole"], board)

# the receiver's lens dome, the clear case
dx_, dy_, dz_, dr_ = RIG["irrx_dome"]
bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=dr_, matrix=Matrix.Translation((dx_, dy_, dz_)))
make("irrx_dome", bm, mat("irrx_lens", (0.012, 0.012, 0.014), rough=0.08, coat=1.0, spec=0.8), board, smooth=True)
bm = bmesh.new()
for v in CASE_TRIS:
    bm.faces.new([bm.verts.new(CASE_M @ Vector(v[k:k + 3])) for k in (0, 3, 6)])
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.000002)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
case_m = mat("case", (0.97, 0.98, 1.0), rough=0.05, trans=1.0, spec=0.5)
bsdf(case_m).inputs["IOR"].default_value = 1.5
case = make("case", bm, case_m, board, smooth=True)
case.modifiers.new("edges", "EDGE_SPLIT").split_angle = math.radians(35)

# the white power LED: off until the cable is in (t.power), keyed on every frame like scene_rfid.py's LEDs
st = RIG["status"]
st_p = [p for p in BOARD["parts"] if p["ref"] == st][0]
es = bsdf(led_mats[st]).inputs["Emission Strength"]
ld = bpy.data.lights.new("glow_status", "POINT")
ld.color = (0.85, 0.92, 1.0)
ld.shadow_soft_size = 0.0008
lo_ = bpy.data.objects.new("glow_status", ld)
coll.objects.link(lo_)
lo_.parent = board
lo_.location = (st_p["x"], st_p["y"], st_p["h"] + 0.0012)
for n in range(1, NF + 1):
    s = 1.0 if tof(n) >= T["power"] else 0.0
    es.default_value = 6.0 * s
    es.keyframe_insert("default_value", frame=n)
    ld.energy = 0.004 * s
    ld.keyframe_insert("energy", frame=n)

# the USB-C cable's plug seats against the case's +X wall at USB2 (board-local; the tip reaches into the receptacle)
CASE_XMAX = max((CASE_M @ Vector(v[k:k + 3])).x for v in CASE_TRIS for k in (0, 3, 6))
MOUTH = Vector((CASE_XMAX + 0.0003, USB2["y"], USB2["h"] / 2))

# ---- male-to-male jumpers: row i on the breadboard (the RC522 pin's column) -> CN1's socket
bpy.context.view_layer.update()
Mb = bench.matrix_world.copy()
Mbd = board.matrix_world.copy()
HOUS = 0.014                               # a Dupont housing: 2.54 mm square, 14 mm tall
wire_objs = []
for i, w in enumerate(CFG["wires"]):
    S = Mb @ Vector((colx(RC_COL[w["rc522"]]), ROWY["i"], BBH + HOUS))           # top of the housing in the breadboard
    E = Mbd @ Vector((*cn1_pin(w["pin"]), CN1_H + HOUS))                         # top of the housing in CN1
    wm = mat("wire%d" % i, tuple(w["color"]), rough=0.35, coat=0.2)
    cu = bpy.data.curves.new("wire%d" % i, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = 0.00068
    cu.bevel_resolution = 3
    cu.resolution_u = 24
    cu.use_fill_caps = True
    cu.bevel_factor_mapping_end = "SPLINE"
    sp_ = cu.splines.new("BEZIER")
    sp_.bezier_points.add(1)
    p0, p1 = sp_.bezier_points
    span = (E - S).length
    lift = 0.012 + 0.18 * span + 0.0025 * ((i * 3) % 5)     # the longer jumpers arch higher, so the bundle nests
    side = Mb.to_3x3() @ Vector((0, (i - 3) * 0.0016, 0))
    p0.co, p1.co = S, E
    p0.handle_left_type = p0.handle_right_type = p1.handle_left_type = p1.handle_right_type = "FREE"
    p0.handle_right = S + Vector((0, 0, lift)) + side
    p0.handle_left = S - Vector((0, 0, 0.005))
    p1.handle_left = E + Vector((0, 0, lift)) + side
    p1.handle_right = E - Vector((0, 0, 0.005))
    ob = bpy.data.objects.new("wire%d" % i, cu)
    coll.objects.link(ob)
    cu.materials.append(wm)
    h0 = box("jbb%d" % i, (0, 0, -HOUS / 2), (P, P, HOUS), M["plastic"], None, bevel=0.0002, seg=1)
    h1 = box("jhd%d" % i, (0, 0, -HOUS / 2), (P, P, HOUS), M["plastic"], None, bevel=0.0002, seg=1)
    for h in (h0, h1):
        h.rotation_euler = (0, 0, CANG)
    ws = T["wiresFrom"] + i * T["wireStep"]
    for n in range(1, NF + 1):
        t = tof(n)
        vis_0, vis_w, vis_1 = t >= ws, t >= ws + 0.08, t >= ws + 0.33
        if n == 1 or abs(t - ws) < 0.6 / FPS + 0.5 or n == NF:
            h0.location = S + Vector((0, 0, 0.008 * (1 - ease_out(lin(t, ws, ws + 0.12)))))
            h1.location = E + Vector((0, 0, 0.008 * (1 - ease_out(lin(t, ws + 0.33, ws + 0.45)))))
            cu.bevel_factor_end = max(0.001, ease(lin(t, ws + 0.08, ws + 0.40)))
            h0.keyframe_insert("location", frame=n)
            h1.keyframe_insert("location", frame=n)
            cu.keyframe_insert("bevel_factor_end", frame=n)
            for o, v in ((h0, vis_0), (ob, vis_w), (h1, vis_1)):
                o.hide_render = not v
                o.keyframe_insert("hide_render", frame=n)
    wire_objs.append(ob)

# ---- cards: rest on the desk left of the breadboard, land on the RC522's antenna (past the breadboard's front edge)
CARD_W, CARD_H, CARD_T = 0.0856, 0.054, 0.00076
card_edge = mat("card_edge", (0.85, 0.85, 0.83), rough=0.4)
cards = {}
for nm, file in (("card1", "card1.png"), ("card2", "card2.png")):
    cards[nm] = prism(nm, rrect(CARD_W, CARD_H, 0.0032), -CARD_T / 2, CARD_T / 2, tex_mat(nm, file, rough=0.3, coat=0.4),
                      card_edge, None, (-CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H))
REST = {"card1": (Vector((-0.074, -0.052, CARD_T / 2)), math.radians(96)),
        "card2": (Vector((-0.080, -0.110, CARD_T / 2)), math.radians(84))}
RC_TOP = BBH + SPACER + RCT
ON = (Vector((RXc + 0.004, -0.0415, RC_TOP + 0.0012 + CARD_T / 2)), math.radians(3))   # over the antenna, clear of the chip


def card_pose(rest, t, moves):
    """moves: list of (t0, t1, to_reader: bool); returns bench-local (pos, yaw)"""
    p, a = rest
    for t0, t1, on in moves:
        if t < t0:
            break
        k = ease(lin(t, t0, t1))
        a0, b0 = (rest, ON) if on else (ON, rest)
        p = a0[0].lerp(b0[0], k) + Vector((0, 0, 0.034 * math.sin(math.pi * k) ** 0.5))   # up early: clears the breadboard's edge
        a = a0[1] + (b0[1] - a0[1]) * k
    return p, a


MOVES = {"card1": [(*T["card1On"], True), (*T["card1Off"], False)], "card2": [(*T["card2On"], True)]}
for nm, ob in cards.items():
    for n in range(1, NF + 1):
        t = tof(n)
        busy = any(t0 - 2 / FPS <= t <= t1 + 2 / FPS for t0, t1, _ in MOVES[nm])
        if busy or n in (1, NF):
            p, a = card_pose(REST[nm], t, MOVES[nm])
            ob.location = Mb @ p
            ob.rotation_euler = (0, 0, CANG + a)
            ob.keyframe_insert("location", frame=n)
            ob.keyframe_insert("rotation_euler", frame=n)

RCC = Mb @ Vector((RXc + 0.004, -0.040, 0.012))     # the reader's antenna, for the camera
WC = Mb @ Vector((0.034, 0.011, 0.016))             # the jumpers, between row i and CN1
CC = Mb @ Vector((0.006, -0.022, 0.0))              # the whole bench
