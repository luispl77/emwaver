# The RFID bench, exec'd by scene_rfid.py right after the Black Pill is built (shares its globals):
# a half breadboard under the Black Pill, an RC522 on the desk with its header up, seven Dupont wires that
# draw themselves in (rfid.json wires / wireRule), and two cards: the original and the blank it is cloned onto.
# Bench-local metres; the bench is the empty `bench` at CPOS, yawed CANG.

BB_L, BB_W = 0.0825, 0.0545
bench = empty("bench", CPOS)
bench.rotation_euler = (0, 0, CANG)
TEX = A.tex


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


def prism(name, outline, z0, z1, top_mat, side_mat, parent, uvbox, loc=(0, 0, 0), rot_z=0.0):
    """extrude a 2D outline from z0 to z1; the top face gets top_mat with UVs over uvbox (x0, y0, w, h)"""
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
    x0, y0, w, h = uvbox
    for l in top.loops:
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


def rect(w, h):
    return [(w / 2, h / 2), (-w / 2, h / 2), (-w / 2, -h / 2), (w / 2, -h / 2)]


# ---- breadboard (the Black Pill straddles it; its pins sit between rows d/e and f/g, hidden under the strips)
bb_side = mat("bb_side", (0.78, 0.77, 0.73), rough=0.5)
prism("breadboard", rrect(BB_L, BB_W, 0.0012), 0.0, BBH, tex_mat("bb_top", "breadboard.png", rough=0.55), bb_side, bench,
      (-BB_L / 2, -BB_W / 2, BB_L, BB_W))

# ---- pin labels along the Black Pill's A row (y = -7.62 mm, the side facing the reader)
ROW = ["VB", "C13", "C14", "C15", "R", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "B0", "B1", "B2", "B10", "3V3", "G", "5V"]
for i, nm in enumerate(ROW):
    text("lbl_" + nm, nm, ((9.5 - i) * 0.00254, -0.0052, top + 0.00001), 0.00078, M["silk"], board, rot_z=math.radians(90))

# ---- RC522: header end toward the breadboard, rotated so its long axis runs along bench -y
RX, RY = 0.002, -0.0625
rc = empty("rc522", (RX, RY, 0))
rc.parent = bench
rc.rotation_euler = (0, 0, math.radians(-90))
RCT = 0.0016
prism("rc_pcb", rrect(0.060, 0.039, 0.0008), 0.0, RCT, tex_mat("rc_top", "rc522.png", rough=0.4, coat=0.35),
      mat("rc_edge", (0.05, 0.16, 0.38), rough=0.5), rc, (-0.030, -0.0195, 0.060, 0.039))
box("rc_chip", (-0.013, 0.0, RCT + 0.00045), (0.005, 0.005, 0.0009), M["chip"], rc, bevel=0.0001, seg=1)
text("rc_chip_t", "MFRC522", (-0.013, 0.0, RCT + 0.00091), 0.0007, M["mark"], rc, rot_z=math.radians(90))
box("rc_xtal", (-0.019, -0.011, RCT + 0.0018), (0.0105, 0.0042, 0.0036), M["steel"], rc, bevel=0.0012, seg=4)
for x, y in ((-0.008, 0.007), (-0.008, -0.007), (-0.018, 0.006), (-0.0205, 0.0115), (-0.011, 0.0125), (-0.006, -0.012)):
    box("rc_c", (x, y, RCT + 0.0003), (0.0016, 0.0008, 0.0006), M["cap"], rc)
HX = -0.030 + 0.00254
box("rc_strip", (HX, 0, RCT + 0.00125), (0.00254, 0.0203, 0.0025), M["plastic"], rc, bevel=0.0002, seg=1)
bm = bmesh.new()
for k in range(8):
    bm_box(bm, (HX, (3.5 - k) * 0.00254, (RCT + 0.0101) / 2 - 0.0005), (0.00064, 0.00064, 0.0101 + 0.001 - RCT))
make("rc_pins", bm, M["gold"], rc)
RC_NAMES = ["SDA", "SCK", "MOSI", "MISO", "IRQ", "GND", "RST", "3.3V"]

# ---- Dupont wires
bpy.context.view_layer.update()
Mb = bench.matrix_world.copy()
Mr = rc.matrix_world.copy()
Mbd = board.matrix_world.copy()
HOUS = 0.014
wire_objs = []
for i, w in enumerate(CFG["wires"]):
    k = RC_NAMES.index(w["rc522"])
    j = ROW.index(w["pill"])
    S = Mr @ Vector((HX, (3.5 - k) * 0.00254, 0.0046 + HOUS))                 # top of the female housing
    E = Mbd @ Vector(((9.5 - j) * 0.00254, -0.01397, -0.0025)) + Vector((0, 0, HOUS))   # top of the male housing (row b)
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
    lift = 0.020 + 0.0025 * ((i * 3) % 5)
    side = Vector(((i - 3) * 0.0012, 0, 0))
    p0.co, p1.co = S, E
    p0.handle_left_type = p0.handle_right_type = p1.handle_left_type = p1.handle_right_type = "FREE"
    p0.handle_right = S + Vector((0, 0, lift)) + side
    p0.handle_left = S - Vector((0, 0, 0.005))
    p1.handle_left = E + Vector((0, 0, lift)) + side
    p1.handle_right = E - Vector((0, 0, 0.005))
    ob = bpy.data.objects.new("wire%d" % i, cu)
    coll.objects.link(ob)
    cu.materials.append(wm)
    hf = box("fem%d" % i, (0, 0, -HOUS / 2), (0.00254, 0.00254, HOUS), M["plastic"], None, bevel=0.0002, seg=1)
    hm = box("male%d" % i, (0, 0, -HOUS / 2), (0.00254, 0.00254, HOUS), M["plastic"], None, bevel=0.0002, seg=1)
    for h in (hf, hm):
        h.rotation_euler = (0, 0, CANG)
    ws = T["wiresFrom"] + i * T["wireStep"]
    for n in range(1, NF + 1):
        t = tof(n)
        vis_f, vis_w, vis_m = t >= ws, t >= ws + 0.08, t >= ws + 0.33
        if n == 1 or abs(t - ws) < 0.6 / FPS + 0.5 or n == NF:
            hf.location = S + Vector((0, 0, 0.008 * (1 - ease_out(lin(t, ws, ws + 0.12)))))
            hm.location = E + Vector((0, 0, 0.008 * (1 - ease_out(lin(t, ws + 0.33, ws + 0.45)))))
            cu.bevel_factor_end = max(0.001, ease(lin(t, ws + 0.08, ws + 0.40)))
            hf.keyframe_insert("location", frame=n)
            hm.keyframe_insert("location", frame=n)
            cu.keyframe_insert("bevel_factor_end", frame=n)
            for o, v in ((hf, vis_f), (ob, vis_w), (hm, vis_m)):
                o.hide_render = not v
                o.keyframe_insert("hide_render", frame=n)
    wire_objs.append(ob)

# ---- cards: rest on the desk left of the reader, land on its antenna, the original goes back, the blank comes in
CARD_W, CARD_H, CARD_T = 0.0856, 0.054, 0.00076
card_edge = mat("card_edge", (0.85, 0.85, 0.83), rough=0.4)
cards = {}
for nm, file in (("card1", "card1.png"), ("card2", "card2.png")):
    cards[nm] = prism(nm, rrect(CARD_W, CARD_H, 0.0032), -CARD_T / 2, CARD_T / 2, tex_mat(nm, file, rough=0.3, coat=0.4),
                      card_edge, None, (-CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H))
REST = {"card1": (Vector((-0.072, -0.050, CARD_T / 2)), math.radians(96)),
        "card2": (Vector((-0.078, -0.108, CARD_T / 2)), math.radians(84))}
ON = (Vector((RX + 0.004, RY - 0.014, 0.0030)), math.radians(3))   # over the antenna, clear of the crystal


def card_pose(rest, t, moves):
    """moves: list of (t0, t1, to_reader: bool); returns bench-local (pos, yaw)"""
    p, a = rest
    for t0, t1, on in moves:
        if t < t0:
            break
        k = ease(lin(t, t0, t1))
        a0, b0 = (rest, ON) if on else (ON, rest)
        p = a0[0].lerp(b0[0], k) + Vector((0, 0, 0.028 * math.sin(math.pi * k)))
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

RCC = Mb @ Vector((RX, RY - 0.012, 0.003))          # the reader, for the camera
WC = Mb @ Vector((0.002, -0.026, 0.010))            # between the reader's header and the board's A row
CC = Mb @ Vector((-0.01, -0.035, 0.0))              # the whole bench
