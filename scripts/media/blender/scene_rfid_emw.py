"""
EMWaver Blender film 2, RFID, the EMWaver cut (Luís, 2026-12-05): scene_rfid.py's story, laptop, cable, lights and
camera language with the EMWaver board (STM32F042, in its clear case) instead of the Black Pill. The RC522 stands in
the breadboard by its header; seven male-to-male jumpers run from the breadboard to the board's 2x4 GPIO header (CN1);
the board lies on the desk beside the breadboard and a USB-C cable plugs into its edge receptacle (USB2). The bench
and the board are rfid_emw_bench.py, exec'd in this file's globals. Timeline and copy: rfid_emw.json. Textures:
tex_rfid_emw.py (--tex DIR: the bench's PNGs and tex_link.py's board.json, board textures and case.stl).

Run (Blender 4.5 LTS, on the render box):
  blender -b -P scene_rfid_emw.py -- --screen DIR --tex DIR --out DIR [--aspect 16x9|9x16] [--still 2.0 9.0 ...]
                              [--samples 96] [--pct 100] [--from 1 --to 1020] [--save scene.blend]
--still renders those seconds to out/still-<aspect>-<t>.png; otherwise frames out/<aspect>/#####.png.
"""
import bpy, bmesh, math, os, sys, json, argparse, random
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--screen", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--aspect", default="16x9")
ap.add_argument("--still", type=float, nargs="*")
ap.add_argument("--samples", type=int, default=96)
ap.add_argument("--pct", type=int, default=100)
ap.add_argument("--from", dest="ffrom", type=int, default=0)
ap.add_argument("--to", dest="fto", type=int, default=0)
ap.add_argument("--save", default="")
ap.add_argument("--cpu", action="store_true")
ap.add_argument("--tex", required=True)
ap.add_argument("--config", default="rfid_emw.json")
A = ap.parse_args(argv)

CFG = json.load(open(os.path.join(HERE, A.config)))
FPS = CFG["fps"]
DUR = CFG["duration"]
NF = int(round(DUR * FPS))
T = CFG["t"]


def clamp(x, a, b):
    return max(a, min(b, x))


def lin(t, a, b):
    return clamp((t - a) / (b - a), 0.0, 1.0)


def ease(x):
    return 0.5 - 0.5 * math.cos(math.pi * clamp(x, 0, 1))


def ease_out(x):
    return 1 - (1 - clamp(x, 0, 1)) ** 3


def tof(n):  # frame number (1-based) -> seconds
    return (n - 1) / FPS


# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.frame_start, scn.frame_end = 1, NF
scn.render.fps = FPS
coll = scn.collection


# ---------------------------------------------------------------- materials
def mat(name, color, rough=0.5, metal=0.0, coat=0.0, emit=None, estr=0.0, spec=0.5, trans=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Specular IOR Level"].default_value = spec
    if trans:
        b.inputs["Transmission Weight"].default_value = trans
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = estr
    return m


M = {
    "alu": mat("alu", (0.36, 0.37, 0.39), rough=0.30, metal=1.0),
    "alu_dark": mat("alu_dark", (0.26, 0.27, 0.29), rough=0.38, metal=1.0),
    "key": mat("key", (0.012, 0.012, 0.014), rough=0.55),
    "glass": mat("glass", (0.004, 0.004, 0.005), rough=0.06, coat=1.0),
    "port": mat("port", (0.005, 0.005, 0.005), rough=0.6),
    "pcb": mat("pcb", (0.012, 0.012, 0.014), rough=0.38, coat=0.25),
    "chip": mat("chip", (0.03, 0.03, 0.032), rough=0.55),
    "silk": mat("silk", (0.75, 0.75, 0.72), rough=0.7),
    "mark": mat("mark", (0.22, 0.22, 0.23), rough=0.8),
    "steel": mat("steel", (0.78, 0.78, 0.80), rough=0.22, metal=1.0),
    "gold": mat("gold", (0.95, 0.74, 0.38), rough=0.25, metal=1.0),
    "tin": mat("tin", (0.80, 0.80, 0.82), rough=0.18, metal=1.0),
    "plastic": mat("plastic", (0.015, 0.015, 0.017), rough=0.45),
    "rubber": mat("rubber", (0.018, 0.018, 0.02), rough=0.5, coat=0.15),
    "cap": mat("cap", (0.42, 0.30, 0.18), rough=0.5),
    "res": mat("res", (0.02, 0.02, 0.02), rough=0.5),
    "desk": None,
}

# the desk: dark oak-ish, a little noise in colour and bump so reflections break up
desk = bpy.data.materials.new("desk")
desk.use_nodes = True
nt = desk.node_tree
bsdf = nt.nodes["Principled BSDF"]
tc = nt.nodes.new("ShaderNodeTexCoord")
mp = nt.nodes.new("ShaderNodeMapping")
mp.inputs["Scale"].default_value = (2.0, 60.0, 2.0)
nz = nt.nodes.new("ShaderNodeTexNoise")
nz.inputs["Scale"].default_value = 3.0
nz.inputs["Detail"].default_value = 8.0
ramp = nt.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].color = (0.020, 0.016, 0.013, 1)
ramp.color_ramp.elements[1].color = (0.050, 0.038, 0.030, 1)
bump = nt.nodes.new("ShaderNodeBump")
bump.inputs["Strength"].default_value = 0.08
bump.inputs["Distance"].default_value = 0.0005
nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
nt.links.new(mp.outputs["Vector"], nz.inputs["Vector"])
nt.links.new(nz.outputs["Fac"], ramp.inputs["Fac"])
nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(nz.outputs["Fac"], bump.inputs["Height"])
nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
bsdf.inputs["Roughness"].default_value = 0.42
bsdf.inputs["Coat Weight"].default_value = 0.25
bsdf.inputs["Coat Roughness"].default_value = 0.2
M["desk"] = desk


# ---------------------------------------------------------------- mesh helpers
def bm_box(bm, c, s, rot_z=0.0):
    m = Matrix.Translation(c) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def bm_cyl(bm, c, r1, r2, h, seg=16):
    m = Matrix.Translation((c[0], c[1], c[2] + h / 2))
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h, matrix=m)


def make(name, bm, material, parent=None, bevel=0.0, seg=3, smooth=False, loc=(0, 0, 0), rot=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    me.materials.append(material)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if bevel:
        bv = ob.modifiers.new("bevel", "BEVEL")
        bv.width = bevel
        bv.segments = seg
        bv.limit_method = "ANGLE"
        bv.harden_normals = smooth
    ob.location = loc
    ob.rotation_euler = rot
    if parent:
        ob.parent = parent
    return ob


def box(name, c, s, material, parent=None, bevel=0.0, seg=3, rot_z=0.0):
    bm = bmesh.new()
    bm_box(bm, c, s, rot_z)
    return make(name, bm, material, parent, bevel, seg, smooth=bevel > 0)


def text(name, body, c, size, material, parent=None, rot_z=0.0, align="CENTER"):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.size = size
    cu.align_x = align
    cu.align_y = "CENTER"
    cu.space_line = 1.0
    ob = bpy.data.objects.new(name, cu)
    coll.objects.link(ob)
    cu.materials.append(material)
    ob.location = c
    ob.rotation_euler = (0, 0, rot_z)
    if parent:
        ob.parent = parent
    return ob


def empty(name, loc=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    coll.objects.link(e)
    e.location = loc
    return e


# ---------------------------------------------------------------- desk + world
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1.5)
make("desk", bm, M["desk"])

world = bpy.data.worlds.new("world")
scn.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.006, 0.008, 0.012, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0

# ---------------------------------------------------------------- laptop
LW, LD, LH = 0.304, 0.212, 0.0115          # base width (x), depth (y), height (z)
LID_T = 0.0058
LID_ANGLE = math.radians(20)               # tilt back from vertical
laptop = empty("laptop")
box("base", (0, 0, LH / 2), (LW, LD, LH), M["alu"], laptop, bevel=0.0035, seg=5)
# keyboard: one mesh of keys in a shallow dark well
box("kbwell", (0, 0.034, LH - 0.0003), (0.276, 0.112, 0.0008), M["alu_dark"], laptop)
bm = bmesh.new()
pitch, ks = 0.0190, 0.0158
rows = [(14, 0), (14, 0), (13, 0.5), (12, 1.0), (11, 1.5)]
for r, (n, off) in enumerate(rows):
    y = 0.081 - r * pitch
    for i in range(n):
        x = (i - (n - 1) / 2) * pitch
        w = ks
        bm_box(bm, (x, y, LH + 0.0004), (w, ks, 0.0011))
y = 0.081 - 5 * pitch
for x, w in [(-0.114, 0.016), (-0.095, 0.016), (-0.076, 0.016), (-0.050, 0.030), (0.0, 0.094), (0.056, 0.030), (0.082, 0.016),
             (0.101, 0.016), (0.120, 0.016)]:
    bm_box(bm, (x, y, LH + 0.0004), (w, ks, 0.0011))
make("keys", bm, M["key"], laptop, bevel=0.0012, seg=2, smooth=True)
box("trackpad", (0, -0.066, LH + 0.00005), (0.13, 0.072, 0.0002), M["alu_dark"], laptop, bevel=0.0001, seg=1)
# USB-C port on the left side
PORT = Vector((-LW / 2, 0.030, 0.0058))
box("port", (PORT.x + 0.0004, PORT.y, PORT.z), (0.0012, 0.0090, 0.0032), M["port"], laptop, bevel=0.0012, seg=3)

# lid: built standing on the hinge, then tilted back
hinge = empty("hinge", (0, LD / 2 - 0.004, LH))
hinge.parent = laptop
hinge.rotation_euler = (-LID_ANGLE, 0, 0)
LIDH = 0.212
box("lid", (0, LID_T / 2, LIDH / 2), (LW, LID_T, LIDH), M["alu"], hinge, bevel=0.003, seg=5)
box("bezel", (0, -0.0002, LIDH / 2 + 0.0005), (LW - 0.006, 0.0006, LIDH - 0.006), M["glass"], hinge)
SW, SH = 0.2860, 0.17875                  # 16:10 panel
SZ0 = 0.0145                               # bottom of the panel above the hinge
bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
vs = [bm.verts.new((-SW / 2, -0.00055, SZ0)), bm.verts.new((SW / 2, -0.00055, SZ0)),
      bm.verts.new((SW / 2, -0.00055, SZ0 + SH)), bm.verts.new((-SW / 2, -0.00055, SZ0 + SH))]
f = bm.faces.new(vs)
for loop, (u, v) in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
    loop[uv].uv = (u, v)
screen_mat = bpy.data.materials.new("screen")
screen_mat.use_nodes = True
snt = screen_mat.node_tree
sb = snt.nodes["Principled BSDF"]
sb.inputs["Base Color"].default_value = (0, 0, 0, 1)
sb.inputs["Roughness"].default_value = 0.05
sb.inputs["Coat Weight"].default_value = 0.0      # matte panel: a glossy one mirrored the soft lights as a dark arc
sb.inputs["Specular IOR Level"].default_value = 0.08
sb.inputs["Roughness"].default_value = 0.35
sb.inputs["Emission Strength"].default_value = 1.0
first = sorted(f for f in os.listdir(A.screen) if f.endswith(".jpg"))[0]
img = bpy.data.images.load(os.path.join(A.screen, first))
img.source = "SEQUENCE"
tex = snt.nodes.new("ShaderNodeTexImage")
tex.image = img
tex.image_user.frame_duration = NF
tex.image_user.frame_start = 1
tex.image_user.frame_offset = 0
tex.image_user.use_auto_refresh = True
tex.interpolation = "Cubic"
snt.links.new(tex.outputs["Color"], sb.inputs["Emission Color"])
make("screen", bm, screen_mat, hinge)
SCREEN_C = (0, -0.001, SZ0 + SH / 2)   # hinge-local centre of the panel

exec(open(os.path.join(HERE, "rfid_emw_bench.py")).read())     # the bench: breadboard, RC522, the EMWaver board, jumpers, cards

# ---------------------------------------------------------------- USB-C cable and plugs
def plug(name):
    p = empty(name)
    box(name + "_body", (0.011, 0, 0), (0.022, 0.0124, 0.0064), M["rubber"], p, bevel=0.0026, seg=5)
    box(name + "_neck", (0.0245, 0, 0), (0.006, 0.0062, 0.0050), M["rubber"], p, bevel=0.0018, seg=4)
    box(name + "_tip", (-0.0033, 0, 0), (0.0066, 0.0083, 0.0025), M["steel"], p, bevel=0.00095, seg=4)
    return p


Pl = plug("plug_laptop")
Pl.location = (PORT.x, PORT.y, PORT.z)
Pl.rotation_euler = (0, 0, math.pi)
Pb = plug("plug_board")
BANG = CANG                                  # the receptacle faces the bench's +x, toward the laptop
SEAT = board.matrix_world @ MOUTH
DIR = Vector((math.cos(BANG), math.sin(BANG), 0))
Pb.rotation_euler = (0, 0, BANG)

cu = bpy.data.curves.new("cable", "CURVE")
cu.dimensions = "3D"
cu.bevel_depth = 0.00215
cu.bevel_resolution = 5
cu.resolution_u = 32
cu.use_fill_caps = True
sp = cu.splines.new("BEZIER")
sp.bezier_points.add(2)
cable = bpy.data.objects.new("cable", cu)
coll.objects.link(cable)
cu.materials.append(M["rubber"])
for bp in sp.bezier_points:
    bp.handle_left_type = bp.handle_right_type = "FREE"
TL = Vector((PORT.x - 0.027, PORT.y, PORT.z))          # laptop plug's tail


def plug_at(t):
    k = ease_out(lin(t, T["plugStart"], T["plugSeated"]))
    lift = 0.0045 * (1 - ease(lin(t, T["plugStart"], T["plugSeated"] - 0.35)))
    return SEAT + DIR * (0.042 * (1 - k)) + Vector((0, 0, lift))


def set_cable(t, n=None):
    o = plug_at(t)
    Pb.location = o
    tb = o + DIR * 0.027
    mid = Vector(((tb.x + TL.x) / 2 - 0.006, (tb.y + TL.y) / 2 - 0.022, 0.00215))   # a loose bow toward the front
    along = (TL - tb).normalized()
    along.z = 0
    pts = sp.bezier_points
    pts[0].co = tb
    pts[0].handle_right = tb + DIR * 0.03
    pts[0].handle_left = tb - DIR * 0.03
    pts[1].co = mid
    pts[1].handle_left = mid - along * 0.028
    pts[1].handle_right = mid + along * 0.028
    pts[2].co = TL
    pts[2].handle_left = TL + Vector((-0.03, 0, 0))
    pts[2].handle_right = TL + Vector((0.03, 0, 0))
    if n is not None:
        Pb.keyframe_insert("location", frame=n)
        for bp in pts:
            bp.keyframe_insert("co", frame=n)
            bp.keyframe_insert("handle_left", frame=n)
            bp.keyframe_insert("handle_right", frame=n)


for n in range(1, NF + 1):
    t = tof(n)
    if T["plugStart"] - 2 / FPS <= t <= T["plugSeated"] + 2 / FPS or n in (1, NF):
        set_cable(t, n)

# ---------------------------------------------------------------- lights
def area(name, loc, aim, size, power, color=(1, 1, 1), glossy=True):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "DISK"
    ld.size = size
    ld.energy = power
    ld.color = color
    ob = bpy.data.objects.new(name, ld)
    coll.objects.link(ob)
    ob.location = loc
    d = Vector(aim) - Vector(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False          # never a white disc in frame or in the screen glass
    ob.visible_glossy = glossy
    return ob


area("key", (-0.55, -0.55, 0.65), (-0.15, -0.02, 0.0), 0.9, 7.0, (1.0, 0.95, 0.9), glossy=False)
area("rim", (0.45, 0.65, 0.35), (-0.2, -0.05, 0.02), 0.5, 10.0, (0.55, 0.8, 1.0))
area("fill", (-0.9, 0.2, 0.15), (-0.3, -0.06, 0.01), 0.6, 2.5, (0.7, 0.85, 1.0), glossy=False)
# a soft top light the metal can reflect without it landing on the screen (it sits behind the camera's view of the lid)
area("top", (0.0, -0.25, 0.9), (0.0, 0.0, 0.0), 1.2, 6.0, (0.9, 0.95, 1.0))

# ---------------------------------------------------------------- camera (computed per frame: Hermite through shot keys)
bpy.context.view_layer.update()
SC = hinge.matrix_world @ Vector(SCREEN_C)                       # screen centre, world
SN = (hinge.matrix_world.to_3x3() @ Vector((0, -1, 0))).normalized()   # screen normal, toward the viewer


def at(base, off):
    return Vector(base) + Vector(off)




def shot(cam, aim, f, lens):
    return (Vector(cam), Vector(aim), f, lens)


V = Vector
if A.aspect == "9x16":
    SCc = shot(SC + SN * 0.36 + V((0.09, 0, 0)), SC + V((0.075, 0, 0)), 8.0, 40.0)        # the chat column
    SCc2 = shot(SC + SN * 0.35 + V((0.09, 0, 0)), SC + V((0.075, 0, 0)), 8.0, 40.0)
    SCa = shot(SC + SN * 0.36 + V((-0.04, 0, 0)), SC + V((-0.055, 0, 0)), 8.0, 40.0)      # the app
    SCa2 = shot(SC + SN * 0.35 + V((-0.04, 0, 0)), SC + V((-0.055, 0, 0)), 8.0, 40.0)
    WIDE_AIM = CC + (SC - CC) * 0.38 + V((0, 0, -0.03))
    W0 = shot(CC + V((-0.10, -0.44, 0.32)), WIDE_AIM, 40.0, 30.0)
    W1 = shot(CC + V((-0.09, -0.41, 0.30)), WIDE_AIM, 40.0, 30.0)
    WC9 = WC + V((-0.004, -0.012, -0.004))         # a little toward the reader: the jumpers and the RC522 fill the frame
    WR = shot(WC9 + V((-0.05, -0.15, 0.15)), WC9, 9.0, 40.0)
    WR2 = shot(WC9 + V((-0.04, -0.14, 0.14)), WC9, 9.0, 40.0)
    # (the plug shots lean left of the seat so the status LED by the face plug is in frame when it lights)
    PG = shot(SEAT + V((-0.05, -0.20, 0.095)), SEAT + V((-0.006, 0.012, 0)), 11.0, 40.0)
    PG2 = shot(SEAT + V((-0.045, -0.185, 0.088)), SEAT + V((-0.006, 0.012, 0)), 11.0, 40.0)
    RD = shot(RCC + V((-0.06, -0.19, 0.19)), RCC, 11.0, 40.0)
    RD2 = shot(RCC + V((-0.055, -0.18, 0.18)), RCC, 11.0, 40.0)
    S1, S1b, S2, S2b, S3, S4 = SCc, SCc2, SCc, SCc2, SCa, SCa
else:
    SC1 = shot(SC + SN * 0.46 + V((0.03, 0, 0)), SC, 8.0, 50.0)
    SC2 = shot(SC + SN * 0.44 + V((0.02, 0, 0)), SC, 8.0, 50.0)
    WIDE_AIM = CC + (SC - CC) * 0.40 + V((0, 0, -0.02))
    W0 = shot(CC + V((-0.21, -0.42, 0.23)), WIDE_AIM, 40.0, 35.0)
    W1 = shot(CC + V((-0.195, -0.40, 0.215)), WIDE_AIM, 40.0, 35.0)
    WR = shot(WC + V((-0.06, -0.13, 0.12)), WC, 9.0, 50.0)
    WR2 = shot(WC + V((-0.05, -0.12, 0.11)), WC, 9.0, 50.0)
    PG = shot(SEAT + V((-0.075, -0.19, 0.068)), SEAT + V((0.004, 0.012, 0)), 11.0, 50.0)
    PG2 = shot(SEAT + V((-0.068, -0.175, 0.062)), SEAT + V((0.004, 0.012, 0)), 11.0, 50.0)
    RD = shot(RCC + V((-0.08, -0.18, 0.15)), RCC, 11.0, 50.0)
    RD2 = shot(RCC + V((-0.072, -0.168, 0.14)), RCC, 11.0, 50.0)
    S1, S1b, S2, S2b, S3, S4 = SC1, SC2, SC1, SC2, SC1, SC2
# each pair holds a shot; the camera eases between them (hermite below is an eased per-segment lerp)
PLAN = [(0.0, W0), (2.4, W1), (4.0, S1), (7.4, S1b), (8.6, WR), (13.4, WR2), (14.1, PG), (15.6, PG2),
        (16.6, S2), (22.0, S2b), (22.9, RD), (24.0, RD2), (24.9, S3), (26.0, S3), (26.9, RD), (28.2, RD2),
        (29.2, S4), (31.6, S4), (33.0, W1), (34.0, W0)]
KEYS = [(t, c, a, f, l) for t, (c, a, f, l) in PLAN]
LENS = KEYS[0][4]


def hermite(t, idx):
    ks = KEYS
    if t <= ks[0][0]:
        return ks[0][idx]
    if t >= ks[-1][0]:
        return ks[-1][idx]
    for i in range(len(ks) - 1):
        t0, t1 = ks[i][0], ks[i + 1][0]
        if t <= t1:
            break
    p0, p1 = ks[i][idx], ks[i + 1][idx]
    h = t1 - t0

    # eased per segment (zero speed at every key): neighbour tangents made the camera swing sideways before a move
    return p0 + (p1 - p0) * ease((t - t0) / h)


cd = bpy.data.cameras.new("cam")
cd.lens = LENS
cd.sensor_width = 36
cd.clip_start = 0.005
cd.dof.use_dof = True
cam = bpy.data.objects.new("cam", cd)
coll.objects.link(cam)
scn.camera = cam
aim = empty("aim")
cd.dof.focus_object = aim
tr = cam.constraints.new("TRACK_TO")
tr.target = aim
tr.track_axis = "TRACK_NEGATIVE_Z"
tr.up_axis = "UP_Y"
for n in range(1, NF + 1):
    t = tof(n)
    cam.location = hermite(t, 1)
    aim.location = hermite(t, 2)
    cd.dof.aperture_fstop = hermite(t, 3)
    cd.lens = hermite(t, 4)
    cam.keyframe_insert("location", frame=n)
    aim.keyframe_insert("location", frame=n)
    cd.dof.keyframe_insert("aperture_fstop", frame=n)
    cd.keyframe_insert("lens", frame=n)

# ---------------------------------------------------------------- render settings
r = scn.render
r.engine = "CYCLES"
if A.aspect == "9x16":
    r.resolution_x, r.resolution_y = 1080, 1920
else:
    r.resolution_x, r.resolution_y = 1920, 1080
r.resolution_percentage = A.pct
r.image_settings.file_format = "PNG"
r.image_settings.color_mode = "RGB"
r.use_persistent_data = True
scn.view_settings.view_transform = "Standard"
scn.view_settings.look = "None"
scn.view_settings.exposure = 0.0
cy = scn.cycles
cy.samples = A.samples
cy.use_adaptive_sampling = True
cy.adaptive_threshold = 0.015
cy.use_denoising = True
cy.max_bounces = 8
cy.caustics_reflective = False
cy.caustics_refractive = False
cy.blur_glossy = 1.0
if not A.cpu:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            devs = [d for d in prefs.devices if d.type == kind]
            if devs:
                for d in prefs.devices:
                    d.use = d.type == kind
                cy.device = "GPU"
                cy.denoiser = "OPTIX" if kind == "OPTIX" else "OPENIMAGEDENOISE"
                print(f"render device: {kind} x{len(devs)}: {[d.name for d in devs]}")
                break
        except Exception as e:
            print("no", kind, e)

# glow on the LEDs only (the screen stays at ≤ 1.0 and does not bloom)
scn.use_nodes = True
ct = scn.node_tree
for nd in list(ct.nodes):
    ct.nodes.remove(nd)
rl = ct.nodes.new("CompositorNodeRLayers")
gl = ct.nodes.new("CompositorNodeGlare")
gl.glare_type = "FOG_GLOW"
for k, v in (("quality", "HIGH"), ("threshold", 1.6), ("size", 7), ("Threshold", 1.6), ("Size", 0.12), ("Strength", 0.6)):
    if k in gl.inputs:           # 4.4+ moved the options to sockets
        try:
            gl.inputs[k].default_value = v
        except Exception as e:
            print("glare", k, e)
    elif hasattr(gl, k):
        setattr(gl, k, v)
for nm in gl.inputs.keys():
    print("glare input:", nm)
co = ct.nodes.new("CompositorNodeComposite")
ct.links.new(rl.outputs["Image"], gl.inputs["Image"])
ct.links.new(gl.outputs["Image"], co.inputs["Image"])

if A.save:
    bpy.ops.wm.save_as_mainfile(filepath=A.save)

os.makedirs(A.out, exist_ok=True)
if A.still:
    for s in A.still:
        n = int(round(s * FPS)) + 1
        scn.frame_set(n)
        r.filepath = os.path.join(A.out, f"still-{A.aspect}-{s:05.2f}.png")
        bpy.ops.render.render(write_still=True)
        print("still", s, "->", r.filepath, flush=True)
else:
    scn.frame_start = A.ffrom or 1
    scn.frame_end = A.fto or NF
    r.filepath = os.path.join(A.out, A.aspect, "#####")
    r.use_overwrite = False          # frames already on disk are skipped, so a run that dies just restarts
    bpy.ops.render.render(animation=True)
