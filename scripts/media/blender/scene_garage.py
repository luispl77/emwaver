"""
EMWaver Blender film 4, the garage remote clone (Luís, 2026-11-08): evening, a closed sectional garage door; the left hand
holds the garage remote, the right the phone with the EMWaver plugged in, the real Sub-GHz scanner on its Record tab.
The thumb taps Record, the remote's button is pressed by the board (its LED blinks), the waveform appears and is saved
as "Garage"; the remote goes away, a swipe, the thumb taps Replay, the board's TX LED pulses and a ripple leaves its
antenna, and the door rolls up into the lit garage.

Built in code, no assets. Plain maths (door track, phone placement, board pose, remote, hands posed by IK, camera plan)
is in rig_garage.py; the set (house front, driveway, door, garage inside) is garage_set.py, exec'd here; the board's
outline and parts come from tex_tesla.py's board.json and textures (--tex DIR); the phone screen is the image sequence
screen-garage.html renders (--screen DIR). Timeline and copy: garage.json. Adapted from scene_tesla.py.

Run (Blender 4.5 LTS, on the render box):
  blender -b -P scene_garage.py -- --screen DIR --tex DIR --out DIR [--aspect 16x9|9x16] [--still 2.0 9.0 ...]
                                   [--samples 64] [--pct 100] [--from 1 --to 780] [--save scene.blend]
--still renders those seconds to out/still-<aspect>-<t>.png; otherwise frames from..to are rendered one by one to
out/<aspect>/#####.png (the state is set in Python per frame, no keyframes; frames already on disk are skipped).
"""
import bpy, bmesh, math, os, sys, json, argparse, random
from mathutils import Vector, Matrix, Quaternion

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig_garage as R

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--screen", required=True)
ap.add_argument("--tex", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--aspect", default="16x9")
ap.add_argument("--still", type=float, nargs="*")
ap.add_argument("--samples", type=int, default=64)
ap.add_argument("--pct", type=int, default=100)
ap.add_argument("--from", dest="ffrom", type=int, default=0)
ap.add_argument("--to", dest="fto", type=int, default=0)
ap.add_argument("--save", default="")
ap.add_argument("--cpu", action="store_true")
ap.add_argument("--config", default="garage.json")
ap.add_argument("--debugcam", default="", help="checks only: 'cx,cy,cz,ax,ay,az,lens' camera and aim in the phone frame")
A = ap.parse_args(argv)

CFG = json.load(open(os.path.join(HERE, A.config)))
FPS = CFG["fps"]
NF = int(round(CFG["duration"] * FPS))
T = CFG["t"]
U = CFG["ui"]
R.CFG_DURATION = CFG["duration"]
BOARD = json.load(open(os.path.join(A.tex, "board.json")))


def tof(n):
    return (n - 1) / FPS


V = Vector

# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.frame_start, scn.frame_end = 1, NF
scn.render.fps = FPS
coll = scn.collection


# ---------------------------------------------------------------- materials
def mat(name, color, rough=0.5, metal=0.0, coat=0.0, emit=None, estr=0.0, spec=0.5, trans=0.0, coat_rough=0.03):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = coat_rough
    b.inputs["Specular IOR Level"].default_value = spec
    if trans:
        b.inputs["Transmission Weight"].default_value = trans
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = estr
    return m


def bsdf(m):
    return m.node_tree.nodes["Principled BSDF"]


M = {
    "phone_frame": mat("phone_frame", (0.16, 0.16, 0.17), rough=0.30, metal=1.0),
    "phone_back": mat("phone_back", (0.03, 0.032, 0.036), rough=0.35, coat=0.6),
    "phone_bezel": mat("phone_bezel", (0.0, 0.0, 0.0), rough=0.08, coat=1.0),
    "port_hole": mat("port_hole", (0.002, 0.002, 0.002), rough=0.7),
    "pcb_edge": mat("pcb_edge", (0.03, 0.032, 0.03), rough=0.6),
    "chip": mat("chip", (0.025, 0.025, 0.027), rough=0.5),
    "steel": mat("steel", (0.42, 0.42, 0.44), rough=0.42, metal=1.0),
    "tin": mat("tin", (0.70, 0.70, 0.72), rough=0.35, metal=1.0),
    "cap": mat("cap", (0.40, 0.29, 0.17), rough=0.5),
    "ind": mat("ind", (0.06, 0.05, 0.045), rough=0.5),
    "ant": mat("ant", (0.035, 0.035, 0.038), rough=0.55),
    "irdome": mat("irdome", (0.10, 0.06, 0.16), rough=0.05, coat=1.0, spec=0.8),
    "white": mat("white", (0.85, 0.85, 0.82), rough=0.4),
    "knob": mat("knob", (0.02, 0.02, 0.02), rough=0.5),
    "nail": mat("nail", (0.78, 0.56, 0.52), rough=0.25, coat=0.6),
    "sleeve": mat("sleeve", (0.007, 0.008, 0.011), rough=0.95, spec=0.2),
    "sleeve_l": mat("sleeve_l", (0.007, 0.008, 0.011), rough=0.95, spec=0.2),
    "fob": mat("fob", (0.018, 0.018, 0.020), rough=0.32, coat=0.5, coat_rough=0.15),
    "fob_btn": mat("fob_btn", (0.20, 0.20, 0.21), rough=0.65),
    "fob_ring": mat("fob_ring", (0.62, 0.62, 0.64), rough=0.25, metal=1.0),
    "fob_led": mat("fob_led", (0.35, 0.02, 0.02), rough=0.15, coat=1.0, emit=(1.0, 0.05, 0.03), estr=0.0),
}
for k in ("sleeve", "sleeve_l"):
    b = bsdf(M[k])
    b.inputs["Sheen Weight"].default_value = 0.25
    b.inputs["Sheen Tint"].default_value = (0.5, 0.55, 0.65, 1)


def noise_bump(m, scale, strength, dist=0.0003):
    nt = m.node_tree
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = scale
    nz.inputs["Detail"].default_value = 6.0
    bp = nt.nodes.new("ShaderNodeBump")
    bp.inputs["Strength"].default_value = strength
    bp.inputs["Distance"].default_value = dist
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    nt.links.new(nz.outputs["Fac"], bp.inputs["Height"])
    nt.links.new(bp.outputs["Normal"], bsdf(m).inputs["Normal"])


noise_bump(M["sleeve"], 900.0, 0.35, 0.0004)
noise_bump(M["sleeve_l"], 900.0, 0.35, 0.0004)
noise_bump(M["fob"], 1800.0, 0.05, 0.0001)

# skin: subsurface, a slight blotchy tint and a fine pore bump (the Tesla film's)
skin = bpy.data.materials.new("skin")
skin.use_nodes = True
nt = skin.node_tree
sb = nt.nodes["Principled BSDF"]
sb.inputs["Roughness"].default_value = 0.48
sb.inputs["Subsurface Weight"].default_value = 0.45
sb.inputs["Subsurface Radius"].default_value = (1.0, 0.35, 0.18)
sb.inputs["Subsurface Scale"].default_value = 0.0035
sb.inputs["Specular IOR Level"].default_value = 0.45
sb.inputs["Coat Weight"].default_value = 0.08
sb.inputs["Coat Roughness"].default_value = 0.35
tc = nt.nodes.new("ShaderNodeTexCoord")
nz = nt.nodes.new("ShaderNodeTexNoise")
nz.inputs["Scale"].default_value = 60.0
nz.inputs["Detail"].default_value = 3.0
rp = nt.nodes.new("ShaderNodeValToRGB")
rp.color_ramp.elements[0].color = (0.52, 0.31, 0.23, 1)
rp.color_ramp.elements[1].color = (0.62, 0.40, 0.30, 1)
nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
nt.links.new(nz.outputs["Fac"], rp.inputs["Fac"])
nt.links.new(rp.outputs["Color"], sb.inputs["Base Color"])
nz2 = nt.nodes.new("ShaderNodeTexNoise")
nz2.inputs["Scale"].default_value = 2600.0
nz2.inputs["Detail"].default_value = 2.0
bp = nt.nodes.new("ShaderNodeBump")
bp.inputs["Strength"].default_value = 0.12
bp.inputs["Distance"].default_value = 0.0002
nt.links.new(tc.outputs["Object"], nz2.inputs["Vector"])
nt.links.new(nz2.outputs["Fac"], bp.inputs["Height"])
nt.links.new(bp.outputs["Normal"], sb.inputs["Normal"])
M["skin"] = skin

# asphalt (the street beyond the lawn)
asph = mat("asphalt", (0.03, 0.03, 0.032), rough=0.7)
noise_bump(asph, 160.0, 0.25, 0.002)
M["asphalt"] = asph


# ---------------------------------------------------------------- mesh helpers
def link(ob, parent=None):
    coll.objects.link(ob)
    if parent:
        ob.parent = parent
    return ob


def make(name, bm, materials, parent=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in (materials if isinstance(materials, (list, tuple)) else [materials]):
        me.materials.append(m)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return link(bpy.data.objects.new(name, me), parent)


def bevel(ob, w, seg=3, angle=30):
    bv = ob.modifiers.new("bevel", "BEVEL")
    bv.width = w
    bv.segments = seg
    bv.limit_method = "ANGLE"
    bv.angle_limit = math.radians(angle)
    bv.harden_normals = False
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def box(name, c, s, material, parent=None, rot_z=0.0, bev=0.0, seg=2):
    bm = bmesh.new()
    m = Matrix.Translation(c) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((s[0], s[1], s[2], 1))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    ob = make(name, bm, material, parent)
    if bev:
        bevel(ob, bev, seg)
    return ob


def cyl(name, c, r, h, material, parent=None, axis="Z", seg=32, r2=None, bev=0.0):
    bm = bmesh.new()
    rot = {"Z": Matrix.Identity(4), "Y": Matrix.Rotation(math.pi / 2, 4, "X"), "X": Matrix.Rotation(math.pi / 2, 4, "Y")}[axis]
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h,
                          matrix=Matrix.Translation(c) @ rot)
    ob = make(name, bm, material, parent, smooth=True)
    if bev:
        bevel(ob, bev, 3)
    return ob


def empty(name, loc=(0, 0, 0), parent=None):
    e = bpy.data.objects.new(name, None)
    e.location = loc
    return link(e, parent)


def rrect(w, h, r, seg=8):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def prism(name, outline, z0, z1, top_mat, side_mat, parent=None, uvfn=None, bot_mat=None):
    """extrude a CCW outline from z0 to z1; top face material 0 (UV from uvfn(x, y)), sides 1, bottom 2"""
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
    top.material_index = 0
    bot.material_index = 2 if bot_mat else 1
    if uvfn:
        for l in top.loops:
            l[uv].uv = uvfn(l.vert.co.x, l.vert.co.y)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mats = [top_mat, side_mat] + ([bot_mat] if bot_mat else [])
    return make(name, bm, mats, parent)


def frame_matrix(f):
    """a rig Frame -> 4x4 matrix"""
    return Matrix(((f.x[0], f.y[0], f.z[0], f.o[0]), (f.x[1], f.y[1], f.z[1], f.o[1]),
                   (f.x[2], f.y[2], f.z[2], f.o[2]), (0, 0, 0, 1)))


# ---------------------------------------------------------------- world: the blue hour
world = bpy.data.worlds.new("world")
scn.world = world
world.use_nodes = True
wn = world.node_tree
bg = wn.nodes["Background"]
tcw = wn.nodes.new("ShaderNodeTexCoord")
sep = wn.nodes.new("ShaderNodeSeparateXYZ")
ramp = wn.nodes.new("ShaderNodeValToRGB")
cr = ramp.color_ramp
cr.elements[0].position = 0.0
cr.elements[0].color = (0.010, 0.012, 0.020, 1)
cr.elements[1].position = 0.50
cr.elements[1].color = (0.085, 0.060, 0.070, 1)      # the last of the light at the horizon
e = cr.elements.new(0.54)
e.color = (0.040, 0.055, 0.110, 1)
e = cr.elements.new(0.80)
e.color = (0.010, 0.018, 0.045, 1)
mr = wn.nodes.new("ShaderNodeMapRange")
mr.inputs["From Min"].default_value = -1.0
mr.inputs["From Max"].default_value = 1.0
wn.links.new(tcw.outputs["Generated"], sep.inputs["Vector"])
wn.links.new(sep.outputs["Z"], mr.inputs["Value"])
wn.links.new(mr.outputs["Result"], ramp.inputs["Fac"])
wn.links.new(ramp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 1.0

# ---------------------------------------------------------------- the set
exec(open(os.path.join(HERE, "garage_set.py")).read())

# ---------------------------------------------------------------- the phone (phone frame = PHONE root)
PF = R.phone_frame()
PM0 = frame_matrix(PF)
phone = empty("phone_root")
phone.rotation_mode = "QUATERNION"
phone.matrix_world = PM0
outline = rrect(R.PH_W, R.PH_H, R.PH_R, seg=10)
pb = prism("phone_body", outline, -R.PH_T / 2, R.PH_T / 2 - 0.0006, M["phone_frame"], M["phone_frame"], phone, bot_mat=M["phone_back"])
bevel(pb, 0.0016, 4, angle=60)
glass_o = rrect(R.PH_W - 0.0012, R.PH_H - 0.0012, R.PH_R - 0.0006, seg=10)
gl = prism("phone_glass", glass_o, R.PH_T / 2 - 0.0007, R.PH_T / 2, M["phone_bezel"], M["phone_bezel"], phone)
bevel(gl, 0.0005, 2, angle=60)
bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
so = rrect(R.SCR_W, R.SCR_H, R.SCR_R, seg=10)
f = bm.faces.new([bm.verts.new((x, y, R.PH_T / 2 + 0.00005)) for x, y in so])
for l in f.loops:
    l[uv].uv = (l.vert.co.x / R.SCR_W + 0.5, l.vert.co.y / R.SCR_H + 0.5)
screen_mat = bpy.data.materials.new("screen")
screen_mat.use_nodes = True
snt = screen_mat.node_tree
ssb = snt.nodes["Principled BSDF"]
ssb.inputs["Base Color"].default_value = (0, 0, 0, 1)
ssb.inputs["Roughness"].default_value = 0.12
ssb.inputs["Specular IOR Level"].default_value = 0.35
ssb.inputs["Emission Strength"].default_value = 1.0
stex = snt.nodes.new("ShaderNodeTexImage")
stex.interpolation = "Cubic"


def set_screen(n):
    """the phone shows screen/<n>.jpg (one image loaded at a time; the previous one is freed)"""
    path = os.path.join(A.screen, f"{n:05d}.jpg")
    old = stex.image
    if old is not None and old.filepath == path:
        return
    stex.image = bpy.data.images.load(path)
    if old is not None:
        bpy.data.images.remove(old)


set_screen(1)
snt.links.new(stex.outputs["Color"], ssb.inputs["Emission Color"])
make("phone_screen", bm, screen_mat, phone)
bm = bmesh.new()
po = rrect(R.PORT_W_PH, R.PORT_H_PH, R.PORT_H_PH / 2 - 0.00001, seg=6)
f = bm.faces.new([bm.verts.new((x, -R.PH_H / 2 - 0.00012, z)) for x, z in reversed(po)])
make("phone_port", bm, M["port_hole"], phone)
for k in range(6):
    for sgn in (-1, 1):
        cyl(f"spk{sgn}_{k}", (sgn * (0.012 + k * 0.0022), -R.PH_H / 2 - 0.00008, 0.0), 0.00055, 0.0004, M["port_hole"], phone, axis="Y", seg=10)
box("vol_up", (-R.PH_W / 2 - 0.0004, 0.030, 0.0), (0.0012, 0.010, 0.0030), M["phone_frame"], phone, bev=0.0005)
box("vol_dn", (-R.PH_W / 2 - 0.0004, 0.017, 0.0), (0.0012, 0.010, 0.0030), M["phone_frame"], phone, bev=0.0005)
box("power", (R.PH_W / 2 + 0.0004, 0.024, 0.0), (0.0012, 0.016, 0.0030), M["phone_frame"], phone, bev=0.0005)
box("cam_bump", (-0.016, 0.050, -R.PH_T / 2 - 0.0008), (0.030, 0.030, 0.0016), M["phone_back"], phone, bev=0.004)

# ---------------------------------------------------------------- the EMWaver board (board frame, see tex_tesla.py)
UVB = BOARD["uv"]
def board_uv(x, y):
    return ((UVB["CX"] - x / UVB["K"] - UVB["MINX"]) / (UVB["MAXX"] - UVB["MINX"]), 1 - (UVB["YE"] + y / UVB["K"] - UVB["MINY"]) / (UVB["MAXY"] - UVB["MINY"]))


pcb = bpy.data.materials.new("pcb")
pcb.use_nodes = True
nt = pcb.node_tree
pb_ = nt.nodes["Principled BSDF"]
ct = nt.nodes.new("ShaderNodeTexImage")
ct.image = bpy.data.images.load(os.path.join(A.tex, "board_color.png"))
mt = nt.nodes.new("ShaderNodeTexImage")
mt.image = bpy.data.images.load(os.path.join(A.tex, "board_metal.png"))
mt.image.colorspace_settings.name = "Non-Color"
rough = nt.nodes.new("ShaderNodeMapRange")
rough.inputs["To Min"].default_value = 0.42          # matte mask
rough.inputs["To Max"].default_value = 0.22          # ENIG
nt.links.new(ct.outputs["Color"], pb_.inputs["Base Color"])
nt.links.new(mt.outputs["Color"], pb_.inputs["Metallic"])
nt.links.new(mt.outputs["Color"], rough.inputs["Value"])
nt.links.new(rough.outputs["Result"], pb_.inputs["Roughness"])
pb_.inputs["Coat Weight"].default_value = 0.25
pb_.inputs["Coat Roughness"].default_value = 0.25
board = empty("board_root", parent=phone)
board.rotation_mode = "QUATERNION"
TH = BOARD["thickness"]
prism("pcb", [tuple(p) for p in BOARD["outline"]], -TH, 0.0, pcb, M["pcb_edge"], board, uvfn=board_uv)

led_mats = {}
KIND = {"cap": M["cap"], "res": M["chip"], "ind": M["ind"], "sot": M["chip"], "qfn": M["chip"], "xtal": M["steel"],
        "sw": M["steel"], "ant": M["ant"], "irrx": M["steel"], "irled": M["white"], "led": None}
for p in BOARD["parts"]:
    k = p["kind"]
    c = (p["x"], p["y"], p["h"] / 2)
    if k == "led":
        m = mat("led_" + p["ref"], (0.9, 0.9, 0.85), rough=0.3, emit=(0.85, 0.92, 1.0), estr=0.0)
        led_mats[p["ref"]] = m
        box("part_" + p["ref"], c, (p["l"], p["w"], p["h"]), m, board, rot_z=p["rot"], bev=0.00008, seg=1)
        continue
    ob = box("part_" + p["ref"], c, (p["l"], p["w"], p["h"]), KIND[k], board, rot_z=p["rot"],
             bev=min(p["l"], p["w"], p["h"]) * 0.12, seg=1)
    if k in ("cap", "res", "ind") and p["l"] < 0.003:
        for s in (-1, 1):
            ex = p["x"] + s * math.cos(p["rot"]) * (p["l"] / 2 - p["l"] * 0.09)
            ey = p["y"] + s * math.sin(p["rot"]) * (p["l"] / 2 - p["l"] * 0.09)
            box(f"end_{p['ref']}_{s}", (ex, ey, p["h"] / 2), (p["l"] * 0.18, p["w"] * 1.02, p["h"] * 1.02), M["tin"], board, rot_z=p["rot"])
    if k == "irled":
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.0013, matrix=Matrix.Translation((p["x"], p["y"], p["h"])))
        make("irled_dome", bm, M["irdome"], board, smooth=True)
    if k == "irrx":
        cyl("irrx_win", (p["x"], p["y"], p["h"]), 0.0011, 0.0001, M["irdome"], board, seg=24)
    if k == "sw":
        box("sw_knob", (p["x"] - 0.0022, p["y"], p["h"] * 0.55), (0.0014, 0.0016, 0.0011), M["knob"], board, bev=0.0002)
    if k == "ant":
        ux, uy = math.cos(p["rot"]), math.sin(p["rot"])
        for s in (-1, 1):
            box(f"ant_end{s}", (p["x"] + s * ux * (p["l"] / 2 - 0.0008), p["y"] + s * uy * (p["l"] / 2 - 0.0008), p["h"] / 2),
                (0.0016, p["w"] * 1.02, p["h"] * 1.02), M["tin"], board, rot_z=p["rot"])
bl, br, _ = frame_matrix(R.board_frame()).decompose()
board.location, board.rotation_quaternion = bl, br


# the USB-C plug, in its own frame (rig_garage.plug_frame: +Z its axis into the phone, +Y its wide side)
def stadium_prism(name, w, h, z0, z1, material, parent, cx=0.0, cy=0.0):
    """a stadium w (along Y) x h (along X) centred on (cx, cy), from z0 to z1"""
    r = h / 2
    pts = [(cx + r * math.sin(a), cy + w / 2 - r + r * math.cos(a)) for a in [math.radians(-90 + 180 * k / 10) for k in range(11)]]
    pts += [(cx + r * math.sin(a), cy - w / 2 + r + r * math.cos(a)) for a in [math.radians(90 + 180 * k / 10) for k in range(11)]]
    bm = bmesh.new()
    lo = [bm.verts.new((x, y, z0)) for x, y in pts]
    hi = [bm.verts.new((x, y, z1)) for x, y in pts]
    bm.faces.new(lo)
    bm.faces.new(list(reversed(hi)))
    n = len(pts)
    for i in range(n):
        bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make(name, bm, material, parent, smooth=True)


plug = empty("plug_root", parent=phone)
plug.rotation_mode = "QUATERNION"
pl_, pr_, _ = frame_matrix(R.plug_frame()).decompose()
plug.location, plug.rotation_quaternion = pl_, pr_
PLUG_TIP = R.PLUG_COLLAR + R.GAP + R.PLUG_IN
# pose D (scene_tesla.py 693-717): a solder flange on the top face, the shell collar outside the phone, the tongue
box("plug_flange", (0.0, 0.0, 0.0002), (0.0044, 0.0108, 0.0004), M["steel"], plug, bev=0.0001)
stadium_prism("plug_body", 0.0092, 0.0032, 0.0, R.PLUG_COLLAR, M["steel"], plug)
stadium_prism("plug_tongue", R.PLUG_W, R.PLUG_T, R.PLUG_COLLAR - 0.0002, PLUG_TIP, M["steel"], plug)
stadium_prism("plug_mouth", 0.0066, 0.0011, PLUG_TIP - 0.0002, PLUG_TIP + 0.00005, M["port_hole"], plug)

# ---------------------------------------------------------------- the ripple (the Tesla film's): rings round the antenna,
# drawn on a transparent plane parallel to the screen so the cameras in front see them round
ANT = next(p for p in BOARD["parts"] if p["kind"] == "ant")
rip = bpy.data.materials.new("ripple")
rip.use_nodes = True
nt = rip.node_tree
for nd in list(nt.nodes):
    nt.nodes.remove(nd)
out = nt.nodes.new("ShaderNodeOutputMaterial")
tcn = nt.nodes.new("ShaderNodeTexCoord")
vl = nt.nodes.new("ShaderNodeVectorMath")
vl.operation = "LENGTH"
nt.links.new(tcn.outputs["Object"], vl.inputs[0])
RIP_VALUES = []
total = None
for i in range(3):
    rv = nt.nodes.new("ShaderNodeValue")
    av = nt.nodes.new("ShaderNodeValue")
    rv.outputs[0].default_value = 0.0
    av.outputs[0].default_value = 0.0
    RIP_VALUES.append((rv, av))
    d = nt.nodes.new("ShaderNodeMath"); d.operation = "SUBTRACT"
    nt.links.new(vl.outputs["Value"], d.inputs[0]); nt.links.new(rv.outputs[0], d.inputs[1])
    q = nt.nodes.new("ShaderNodeMath"); q.operation = "DIVIDE"; q.inputs[1].default_value = 0.0011
    nt.links.new(d.outputs[0], q.inputs[0])
    s2 = nt.nodes.new("ShaderNodeMath"); s2.operation = "MULTIPLY"
    nt.links.new(q.outputs[0], s2.inputs[0]); nt.links.new(q.outputs[0], s2.inputs[1])
    ng = nt.nodes.new("ShaderNodeMath"); ng.operation = "MULTIPLY"; ng.inputs[1].default_value = -1.0
    nt.links.new(s2.outputs[0], ng.inputs[0])
    ex = nt.nodes.new("ShaderNodeMath"); ex.operation = "EXPONENT"
    nt.links.new(ng.outputs[0], ex.inputs[0])
    am = nt.nodes.new("ShaderNodeMath"); am.operation = "MULTIPLY"
    nt.links.new(ex.outputs[0], am.inputs[0]); nt.links.new(av.outputs[0], am.inputs[1])
    if total is None:
        total = am
    else:
        ad = nt.nodes.new("ShaderNodeMath"); ad.operation = "ADD"
        nt.links.new(total.outputs[0], ad.inputs[0]); nt.links.new(am.outputs[0], ad.inputs[1])
        total = ad
cl = nt.nodes.new("ShaderNodeMath"); cl.operation = "MINIMUM"; cl.inputs[1].default_value = 1.0
nt.links.new(total.outputs[0], cl.inputs[0])
em = nt.nodes.new("ShaderNodeEmission")
em.inputs["Color"].default_value = (0.25, 0.68, 1.0, 1)
em.inputs["Strength"].default_value = 2.2
tr = nt.nodes.new("ShaderNodeBsdfTransparent")
mx = nt.nodes.new("ShaderNodeMixShader")
nt.links.new(cl.outputs[0], mx.inputs["Fac"])
nt.links.new(tr.outputs[0], mx.inputs[1])
nt.links.new(em.outputs[0], mx.inputs[2])
nt.links.new(mx.outputs[0], out.inputs["Surface"])
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.16)
ripple = make("ripple", bm, rip, board)          # in the board's mid-plane at the antenna, as the Tesla film's D
ripple.location = (ANT["x"], ANT["y"], -TH / 2)
for attr in ("visible_diffuse", "visible_shadow", "visible_transmission", "visible_volume_scatter"):
    setattr(ripple, attr, False)

# ---------------------------------------------------------------- the garage remote (fob frame, rig_garage FOB_*)
fob = empty("fob_root", parent=phone)
fob.rotation_mode = "QUATERNION"
fo = rrect(R.FOB_W, R.FOB_L, R.FOB_R, seg=10)
fb = prism("fob_body", fo, -R.FOB_T / 2, R.FOB_T / 2, M["fob"], M["fob"], fob)
bevel(fb, 0.0035, 5, angle=50)
# the seam between the two shells, a lighter face panel, the buttons in their rings, the LED, a key ring
box("fob_seam", (0, 0, -0.0005), (R.FOB_W + 0.0003, R.FOB_L - 2 * R.FOB_R + 0.008, 0.0005), M["port_hole"], fob)
FOB_BTNS = []
for k, (bx_, by_, brr) in enumerate(R.FOB_BTN):
    cyl(f"fob_well{k}", (bx_, by_, R.FOB_T / 2 + 0.00005), brr + 0.0008, 0.0002, M["port_hole"], fob, seg=40)
    btn = cyl(f"fob_btn{k}", (0, 0, 0), brr, 0.0016, M["fob_btn"], fob, seg=40, bev=0.0005)
    btn.location = (bx_, by_, R.FOB_T / 2 + 0.0004)
    FOB_BTNS.append(btn)
    # a raised dot (1) or two (2) on the button
    for j in range(k + 1):
        cyl(f"fob_dot{k}{j}", (bx_ + (j - k / 2) * 0.0022, by_, 0.0), 0.0005, 0.0003, M["fob"], btn, seg=12).location = (
            (j - k / 2) * 0.0022, 0.0, 0.0009)
led = cyl("fob_led", (R.FOB_LED[0], R.FOB_LED[1], R.FOB_T / 2 + 0.0002), 0.0011, 0.0006, M["fob_led"], fob, seg=20, bev=0.0002)
ld = bpy.data.lights.new("fob_led_light", "POINT")
ld.energy, ld.color, ld.shadow_soft_size = 0.0, (1.0, 0.08, 0.04), 0.002
fob_light = link(bpy.data.objects.new("fob_led_light", ld), fob)
fob_light.location = (R.FOB_LED[0], R.FOB_LED[1], R.FOB_T / 2 + 0.003)
ring_r, ring_t = 0.0105, 0.0011


def torus(name, R0, r0, parent, loc, axis_rot):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rows = []
    for i in range(48):
        a = 2 * math.pi * i / 48
        row = []
        for j in range(10):
            b = 2 * math.pi * j / 10
            rr = R0 + r0 * math.cos(b)
            row.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), r0 * math.sin(b))))
        rows.append(row)
    for i in range(48):
        for j in range(10):
            bm.faces.new((rows[i][j], rows[(i + 1) % 48][j], rows[(i + 1) % 48][(j + 1) % 10], rows[i][(j + 1) % 10]))
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(M["fob_ring"])
    ob = link(bpy.data.objects.new(name, me), parent)
    ob.location = loc
    ob.rotation_euler = axis_rot
    return ob


torus("fob_keyring", ring_r, ring_t, fob, (0.0, -R.FOB_L / 2 - ring_r + 0.004, 0.0), (0.0, math.pi / 2, 0.0))
FOB_OBJS = [o for o in coll.objects if o is fob or (o.parent and (o.parent is fob or o.parent.parent is fob))]


# ---------------------------------------------------------------- hands: metaball families, posed in the phone frame
def mb_radius(r_vis, s):
    """Blender's metaball field is s * (1 - d^2/r^2)^3 against threshold 0.6: the radius whose surface is at r_vis"""
    return r_vis / math.sqrt(1 - (0.6 / s) ** (1 / 3))


RES = 0.0009


class Hand:
    """one hand: a metaball object per family (palm, each finger, thumb), nails, and a sleeve on its own root"""
    def __init__(self, side):
        self.side = side
        self.mbs = {}
        self.nails = []
        self.objects = []
        self.sleeve_root = empty("sleeve_root_" + side, parent=phone)
        self.sleeve_root.rotation_mode = "QUATERNION"
        self.objects.append(self.sleeve_root)

    def build(self, fam, nails):
        for name, els in fam.items():
            mb = bpy.data.metaballs.new(f"{self.side}{name}")
            mb.resolution = 0.003
            mb.render_resolution = RES
            mb.threshold = 0.6
            ob = link(bpy.data.objects.new(f"{self.side}{name}", mb), phone)
            ob.data.materials.append(M["skin"])
            for e in els:
                mb.elements.new(type=e["kind"])
            self.mbs[name] = mb
            self.objects.append(ob)
        for k in range(len(nails)):
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=1.0)
            ob = make(f"{self.side}nail{k}", bm, M["nail"], phone, smooth=True)
            ob.rotation_mode = "QUATERNION"
            self.nails.append(ob)
            self.objects.append(ob)
        self.set(fam, nails)

    def set(self, fam, nails):
        for name, els in fam.items():
            mb = self.mbs[name]
            for el, e in zip(mb.elements, els):
                if e["kind"] == "CAPSULE":
                    el.co = e["co"]
                    el.radius = mb_radius(e["r"], e["s"])
                    el.size_x = max(e["half"], 1e-5)
                    el.rotation = V((1, 0, 0)).rotation_difference(V(e["axis"]))
                else:
                    semi = e["semi"]
                    rmax = max(semi)
                    el.co = e["co"]
                    el.radius = mb_radius(rmax, e["s"])
                    el.size_x, el.size_y, el.size_z = semi[0] / rmax, semi[1] / rmax, semi[2] / rmax
                    xa, za = V(e["x"]).normalized(), V(e["z"]).normalized()
                    ya = za.cross(xa).normalized()
                    za = xa.cross(ya)
                    el.rotation = Matrix((xa, ya, za)).transposed().to_quaternion()
                el.stiffness = e["s"]
        for ob, n in zip(self.nails, nails):
            bone, dors = V(n["bone"]).normalized(), V(n["dors"])
            side = dors.cross(bone).normalized()
            dors = bone.cross(side).normalized()
            ob.location = n["co"]
            ob.rotation_quaternion = Matrix((bone, side, dors)).transposed().to_quaternion()
            ob.scale = n["size"]

    def place_sleeve(self, hf, fdir):
        self.sleeve_root.location = hf.p((-0.004, 0.0, 0.0))
        self.sleeve_root.rotation_quaternion = V((1, 0, 0)).rotation_difference(V(fdir).normalized())


def hand_states(t):
    """((hand frame, families, nails), ...) for the right and left hands at t, and the remote's frame, in the phone frame"""
    rhf = R.right_hand_frame()
    famR, nR, _, _ = R.hand_elements(rhf, R.right_hand_pose(t, T, U), "R")
    lhf, ff = R.left_hand_frame(t, T)
    famL, nL, _, _ = R.hand_elements(lhf, R.left_hand_pose(t, T, lhf, ff), "L")
    return (rhf, famR, nR), (lhf, famL, nL), ff


RH, LH = Hand("R"), Hand("L")
(rhf0, famR0, nR0), (lhf0, famL0, nL0), _ = hand_states(T["shot2"] + 0.5)
RH.build(famR0, nR0)
LH.build(famL0, nL0)


def sleeve(hand, material):
    """a dark knit sleeve along the root's +X (the forearm), from just past the wrist toward the elbow"""
    bm = bmesh.new()
    seg, nr = 28, 10
    rows = []
    for k in range(nr + 1):
        s = k / nr
        x = 0.040 + 0.40 * s
        r = 0.031 + 0.017 * s + 0.0025 * math.sin(s * 11)
        rows.append([bm.verts.new((x, r * math.cos(2 * math.pi * j / seg), 1.12 * r * math.sin(2 * math.pi * j / seg))) for j in range(seg)])
    cuff = [bm.verts.new((0.034, 0.027 * math.cos(2 * math.pi * j / seg), 1.12 * 0.027 * math.sin(2 * math.pi * j / seg))) for j in range(seg)]
    for a, b2 in zip([cuff] + rows, rows):
        for j in range(seg):
            bm.faces.new((a[j], a[(j + 1) % seg], b2[(j + 1) % seg], b2[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = make("sleeve_" + hand.side, bm, material, hand.sleeve_root, smooth=True)
    sm = ob.modifiers.new("solid", "SOLIDIFY")
    sm.thickness = 0.003
    sv = ob.modifiers.new("subsurf", "SUBSURF")
    sv.levels = 1
    sv.render_levels = 2
    hand.objects.append(ob)


sleeve(RH, M["sleeve"])
sleeve(LH, M["sleeve_l"])
RH.place_sleeve(rhf0, R.RH_FOREARM)
LH.place_sleeve(lhf0, R.LH_FOREARM)


def ancestors(o):
    while o is not None:
        yield o
        o = o.parent


# what belongs to the person (hidden in the establishing shot); the left hand and the remote once they have gone
PERSON = [o for o in coll.objects if phone in ancestors(o)]
LEFT = set(LH.objects) | {o for o in coll.objects if LH.sleeve_root in ancestors(o)} | set(FOB_OBJS)
print("person objects", len(PERSON), "left hand + remote objects", len(LEFT))

# ---------------------------------------------------------------- lights on the person
def area(name, loc, aim, size, power, color=(1, 1, 1), glossy=True):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "DISK"
    ld.size = size
    ld.energy = power
    ld.color = color
    ob = link(bpy.data.objects.new(name, ld))
    ob.location = loc
    d = V(aim) - V(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
    ob.visible_glossy = glossy
    return ob


# a cool sky rim from behind the house's left, a dim warm fill on the hands (the wall lights are the key)
area("rim_sky", (-6.0, 6.0, 7.0), (0.0, -3.0, 1.0), 6.0, 900.0, (0.55, 0.68, 1.0), glossy=False)
area("fill_hands", tuple(PF.p((0.10, -0.10, 0.45))), tuple(PF.o), 0.5, 3.0, (1.0, 0.85, 0.72), glossy=False)
pl = bpy.data.lights.new("screen_spill", "AREA")
pl.shape = "RECTANGLE"
pl.size, pl.size_y = R.SCR_W * 0.8, R.SCR_H * 0.6
pl.energy = 0.25
pl.color = (0.55, 0.75, 1.0)
spill = link(bpy.data.objects.new("screen_spill", pl), phone)
spill.location = (0, -0.02, R.PH_T / 2 + 0.004)
spill.rotation_euler = (math.pi, 0, 0)
spill.visible_camera = False
spill.visible_glossy = False

# the street lamp behind the viewer mirrors in the glass as a big soft blob over the app: the screen and the glass
# are left out of its light (light linking; else the lamp's glossy is off everywhere)
try:
    no_street = bpy.data.collections.new("no_street")
    for nm in ("phone_screen", "phone_glass"):
        no_street.objects.link(bpy.data.objects[nm])
    bpy.data.objects["street"].light_linking.receiver_collection = no_street
    for co_ in no_street.collection_objects:
        co_.light_linking.link_state = "EXCLUDE"
    print("light linking: the street lamp skips the screen")
except Exception as e:
    print("light linking failed", e)
    bpy.data.objects["street"].visible_glossy = False

# ---------------------------------------------------------------- camera
KEYS = R.shots(A.aspect, PF, T, U, FPS)
cd = bpy.data.cameras.new("cam")
cd.sensor_width = 36
cd.clip_start = 0.01
cd.clip_end = 200.0
cd.dof.use_dof = True
cam = link(bpy.data.objects.new("cam", cd))
scn.camera = cam
aim = empty("aim")
trc = cam.constraints.new("TRACK_TO")
trc.target = aim
trc.track_axis = "TRACK_NEGATIVE_Z"
trc.up_axis = "UP_Y"


# ---------------------------------------------------------------- the state at time t
def ook_on(x):
    """the board's TX LED follows the OOK burst while sending (repeats of the recorded code)"""
    SEND = T["sendTo"] - T["sendFrom"]
    REP = U["repeats"]
    if x < 0 or x > SEND:
        return 0.0
    per = SEND / REP
    k = (x % per) / per
    if k > 0.78:
        return 0.0
    bit = int(k / 0.78 * 26)
    v = math.sin((bit * 3.7 + 1) * 127.1 + 311.7) * 43758.5453
    return 1.0 if (v - math.floor(v)) > 0.45 else 0.0


def handheld(t):
    """a slow breath of hand movement on the phone (a few tenths of a degree, under a millimetre)"""
    a = 0.0045 * math.sin(t * 0.9) + 0.0025 * math.sin(t * 2.3 + 1.0)
    b = 0.0035 * math.sin(t * 1.3 + 2.0) + 0.0020 * math.sin(t * 3.1)
    d = V((0.0006 * math.sin(t * 1.1), 0.0008 * math.sin(t * 0.7 + 0.5), 0.0006 * math.sin(t * 1.7)))
    return Matrix.Translation(PM0.to_3x3() @ d) @ PM0 @ Matrix.Rotation(a, 4, "X") @ Matrix.Rotation(b, 4, "Y")


RING_EVERY, RING_LIFE, RING_R = 0.36, 1.1, 0.085
FOB_LED_W = 0.04


def state(t):
    present = t >= T["shot2"]
    gone = t > T["leftOut"][1] + 0.1
    for o in PERSON:
        o.hide_render = (not present) or (gone and o in LEFT)
    loc, rot, _ = handheld(t).decompose()
    phone.location, phone.rotation_quaternion = loc, rot
    (rhf, famR, nR), (lhf, famL, nL), ff = hand_states(t)
    RH.set(famR, nR)
    LH.set(famL, nL)
    RH.place_sleeve(rhf, R.RH_FOREARM)
    LH.place_sleeve(lhf, R.LH_FOREARM)
    fl, fr, _ = frame_matrix(ff).decompose()
    fob.location, fob.rotation_quaternion = fl, fr
    kp = R.fob_press(t, T)
    bx_, by_, _ = R.FOB_BTN[0]
    FOB_BTNS[0].location = (bx_, by_, R.FOB_T / 2 + 0.0004 - R.FOB_PRESS * kp)
    # the remote's LED: on while the button is held, with the code's flicker
    lit = 0.0
    if kp > 0.6:
        x = (t - T["press"][0]) * 22.0
        lit = 0.55 + 0.45 * (1.0 if (math.sin(x * 7.3) + math.sin(x * 3.1)) > -0.3 else 0.0)
    bsdf(M["fob_led"]).inputs["Emission Strength"].default_value = 30.0 * lit
    fob_light.data.energy = FOB_LED_W * lit
    # the board's TX LED and the ripple while sending
    x = t - T["sendFrom"]
    for ref, m_ in led_mats.items():
        bsdf(m_).inputs["Emission Strength"].default_value = 6.0 * ook_on(x) if ref == "LED_GDO0" else 0.0
    slots = [(0.0, 0.0)] * len(RIP_VALUES)
    k = 0
    while True:
        t0 = T["sendFrom"] + 0.05 + k * RING_EVERY
        if t0 > T["sendTo"] - 0.2:
            break
        age = t - t0
        if 0 <= age < RING_LIFE:
            u = age / RING_LIFE
            rad = 0.006 + RING_R * (1 - (1 - u) ** 1.6)
            amp = 0.6 * (1 - u) ** 1.4 * min(1.0, age / 0.08)
            i = k % len(slots)
            if amp > slots[i][1]:
                slots[i] = (rad, amp)
        k += 1
    for (rv, av), (rad, amp) in zip(RIP_VALUES, slots):
        rv.outputs[0].default_value = rad
        av.outputs[0].default_value = amp
    ripple.hide_render = not any(a > 0 for _, a in slots)
    # the garage: the opener's lights come on, then the door rolls up
    li = R.ease(R.lin(t, T["lightOn"], T["lightOn"] + 0.25))
    for ao in INSIDE_LIGHTS:
        ao.data.energy = 260.0 * li
    for m_ in INSIDE_EMIT:
        bsdf(m_).inputs["Emission Strength"].default_value = 18.0 * li
    a, b = T["doorOpen"]
    u = R.lin(t, a, b)
    kd = 0.97 * (u - math.sin(2 * math.pi * u) / (2 * math.pi)) + 0.03 * R.ease(u)   # starts gently, keeps going, settles
    place_door(kd)
    # camera
    c, a_, fst, lens = R.cam_at(KEYS, t)
    fp = R.focus_at(t, T, c, a_, PF.p((0.0, -0.03, 0.0)), (0.0, 0.3, 1.2))
    cam.location = c
    aim.location = a_
    cd.dof.aperture_fstop = fst
    cd.lens = lens
    cd.dof.focus_distance = (V(fp) - V(c)).length


def set_frame(n):
    scn.frame_set(n)
    set_screen(n)
    state(tof(n))
    bpy.context.view_layer.update()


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
cy.adaptive_threshold = 0.02
cy.use_denoising = True
cy.max_bounces = 8
cy.transparent_max_bounces = 16
cy.caustics_reflective = False
cy.caustics_refractive = False
cy.blur_glossy = 1.0
cy.sample_clamp_indirect = 8.0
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

# glow on the emitters only (the screen stays at <= 1.0 and does not bloom)
scn.use_nodes = True
ctree = scn.node_tree
for nd in list(ctree.nodes):
    ctree.nodes.remove(nd)
rl = ctree.nodes.new("CompositorNodeRLayers")
glare = ctree.nodes.new("CompositorNodeGlare")
glare.glare_type = "FOG_GLOW"
for k, v in (("quality", "HIGH"), ("threshold", 1.4), ("size", 8), ("Threshold", 1.4), ("Size", 0.14), ("Strength", 0.7)):
    if k in glare.inputs:
        try:
            glare.inputs[k].default_value = v
        except Exception as e:
            print("glare", k, e)
    elif hasattr(glare, k):
        setattr(glare, k, v)
co = ctree.nodes.new("CompositorNodeComposite")
ctree.links.new(rl.outputs["Image"], glare.inputs["Image"])
ctree.links.new(glare.outputs["Image"], co.inputs["Image"])

os.makedirs(A.out, exist_ok=True)
if A.save:
    set_frame(int(round((A.still[0] if A.still else T["shot2"] + 1) * FPS)) + 1)
    bpy.ops.wm.save_as_mainfile(filepath=A.save)
if A.still:
    for s in A.still:
        n = int(round(s * FPS)) + 1
        set_frame(n)
        if A.debugcam:
            v = [float(q) for q in A.debugcam.split(",")]
            cam.location, aim.location = PF.p(tuple(v[0:3])), PF.p(tuple(v[3:6]))
            cd.lens = v[6]
            cd.dof.focus_distance = (V(PF.p(tuple(v[3:6]))) - V(cam.location)).length
        r.filepath = os.path.join(A.out, f"still-{A.aspect}-{s:05.2f}.png")
        bpy.ops.render.render(write_still=True)
        print("still", s, "->", r.filepath, flush=True)
else:
    import time
    f0, f1 = A.ffrom or 1, A.fto or NF
    d = os.path.join(A.out, A.aspect)
    os.makedirs(d, exist_ok=True)
    t_start = time.time()
    done = 0
    for n in range(f0, f1 + 1):
        path = os.path.join(d, f"{n:05d}.png")
        if os.path.exists(path):
            continue
        set_frame(n)
        r.filepath = path + ".tmp.png"
        bpy.ops.render.render(write_still=True)
        os.replace(path + ".tmp.png", path)
        done += 1
        el = time.time() - t_start
        print(f"frame {n} ({done} done, {el / done:.2f} s/frame)", flush=True)
