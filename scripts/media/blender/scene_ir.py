"""
EMWaver Blender film, infrared (Luís, 2026-11-08): an evening living room. The EMWaver board is plugged into a phone
running the real Infrared remote app; the TV's own remote is pointed at the board and its Power key is learned and
saved, then the app's remote pad turns the TV on, steps the volume up twice and changes the channel, a soft violet
pulse at the board's IR LED each time.

Built in code, no assets. Plain geometry (phone placement, the seated board, the remote and both hands posed by IK,
the camera plan) is in rig_ir.py; the board's outline and parts come from the EasyEDA source via tex_tesla.py
(--tex DIR: board.json + textures), or for the EMWaver Link from tex_link.py (--config link.json --tex its DIR: the
photo-textured board, its parts, its clear case); the phone screen is the image sequence screen-ir.html renders from the app states
captured from the real app (--screen DIR; --states states.json gives the tapped buttons' rects); the TV picture is the
image sequence .vidwork/blender-ir/tv.py paints (--tv DIR, with tv.json beside it: the picture's mean colour per frame
for the TV's light on the room). Timeline: ir.json. Derived from scene_tesla.py.

Run (Blender 4.5 LTS, on the render box):
  blender -b -P scene_ir.py -- --screen DIR --tex DIR --tv DIR --states FILE --out DIR [--aspect 16x9|9x16]
                               [--still 2.0 9.0 ...] [--samples 64] [--pct 100] [--from 1 --to 840] [--save x.blend]
--still renders those seconds to out/still-<aspect>-<t>.png; otherwise frames from..to go one by one to
out/<aspect>/#####.png (state set in Python per frame; frames on disk are skipped, so a dead run just restarts).
"""
import bpy, bmesh, math, os, sys, json, argparse, random
from mathutils import Vector, Matrix, Quaternion
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig_ir as R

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
ap.add_argument("--config", default="ir.json")
ap.add_argument("--tv", required=True)
ap.add_argument("--states", required=True)
ap.add_argument("--device", choices=("ism", "link"), help="the board (default: the config's \"device\", else ism); --tex must hold it")
ap.add_argument("--debugcam", default="", help="checks only: 'cx,cy,cz,ax,ay,az,lens' camera and aim in the phone frame")
A = ap.parse_args(argv)

CFG = json.load(open(os.path.join(HERE, A.config)))
FPS = CFG["fps"]
NF = int(round(CFG["duration"] * FPS))
T = CFG["t"]
BOARD = json.load(open(os.path.join(A.tex, "board.json")))
DEVICE = A.device or CFG.get("device", "ism")
if BOARD.get("device", "ism") != DEVICE:
    raise SystemExit(f"--device {DEVICE} but {A.tex}/board.json is the {BOARD.get('device', 'ism')} board (tex_link.py makes the link's)")
LINK = DEVICE == "link"
if LINK:
    R.use_board(BOARD["rig"])          # its plug's place, the case's plate between the board and the phone, its IR LED
CW, CH = CFG["screen"]["css"]
STATES = json.load(open(A.states))
TVM = {int(k): v for k, v in json.load(open(os.path.join(A.tv, "tv.json"))).items()}    # the picture's mean colour per frame


def tap_list():
    """[(t, (x, y))]: each tap's point on the glass (the button's centre, or fx of its width, fy of its height) (phone frame), from the captured app's rects"""
    out = []
    for tp in CFG["taps"]:
        x, y, w, h = STATES["rects"][tp["at"]]
        out.append((tp["t"], R.css_to_phone(x + w * tp.get("fx", 0.5), CFG["screen"]["statusbar"] + y + h * tp.get("fy", 0.5), (CW, CH))))
    return out


TAPS = tap_list()
SENDS = [tp["t"] + CFG["send"]["lead"] for tp in CFG["taps"] if tp.get("send")]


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
    "paint": mat("paint", (0.80, 0.81, 0.82), rough=0.32, coat=1.0, coat_rough=0.02),
    "paint_in": mat("paint_in", (0.10, 0.10, 0.11), rough=0.6),
    "glass": mat("glass", (0.004, 0.005, 0.006), rough=0.02, coat=1.0, spec=0.7),
    "trim": mat("trim", (0.012, 0.012, 0.013), rough=0.35, coat=0.4),
    "under": mat("under", (0.008, 0.008, 0.009), rough=0.8),
    "tire": mat("tire", (0.018, 0.018, 0.019), rough=0.75),
    "rim": mat("rim", (0.10, 0.105, 0.11), rough=0.28, metal=1.0),
    "rim_dark": mat("rim_dark", (0.02, 0.021, 0.022), rough=0.4, metal=0.6),
    "tail": mat("tail", (0.5, 0.02, 0.02), rough=0.2, emit=(1.0, 0.03, 0.02), estr=9.0),
    "smoke": mat("smoke", (0.02, 0.005, 0.005), rough=0.08, coat=1.0),
    "recess": mat("recess", (0.006, 0.006, 0.007), rough=0.5),
    "socket": mat("socket", (0.012, 0.012, 0.013), rough=0.5),
    "pinhole": mat("pinhole", (0.001, 0.001, 0.001), rough=0.9),
    "line": mat("line", (0.55, 0.55, 0.52), rough=0.65),
    "pole": mat("pole", (0.05, 0.05, 0.055), rough=0.5, metal=0.6),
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
}
b = bsdf(M["sleeve"])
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
noise_bump(M["tire"], 300.0, 0.15)

# skin: subsurface, a slight blotchy tint and a fine pore bump; kept simple
skin = bpy.data.materials.new("skin")
skin.use_nodes = True
nt = skin.node_tree
sb = nt.nodes["Principled BSDF"]
sb.inputs["Base Color"].default_value = (0.58, 0.36, 0.26, 1)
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

# asphalt: dark aggregate, damp patches that mirror the lights (rougher where dry)
asph = bpy.data.materials.new("asphalt")
asph.use_nodes = True
nt = asph.node_tree
ab = nt.nodes["Principled BSDF"]
tc = nt.nodes.new("ShaderNodeTexCoord")
big = nt.nodes.new("ShaderNodeTexNoise")
big.inputs["Scale"].default_value = 0.35
big.inputs["Detail"].default_value = 4.0
wet = nt.nodes.new("ShaderNodeMapRange")
wet.inputs["From Min"].default_value = 0.46
wet.inputs["From Max"].default_value = 0.60
wet.inputs["To Min"].default_value = 0.62
wet.inputs["To Max"].default_value = 0.06
fine = nt.nodes.new("ShaderNodeTexNoise")
fine.inputs["Scale"].default_value = 160.0
fine.inputs["Detail"].default_value = 6.0
col = nt.nodes.new("ShaderNodeValToRGB")
col.color_ramp.elements[0].color = (0.014, 0.014, 0.015, 1)
col.color_ramp.elements[1].color = (0.040, 0.040, 0.042, 1)
bp = nt.nodes.new("ShaderNodeBump")
bp.inputs["Strength"].default_value = 0.25
bp.inputs["Distance"].default_value = 0.002
nt.links.new(tc.outputs["Object"], big.inputs["Vector"])
nt.links.new(big.outputs["Fac"], wet.inputs["Value"])
nt.links.new(wet.outputs["Result"], ab.inputs["Roughness"])
nt.links.new(tc.outputs["Object"], fine.inputs["Vector"])
nt.links.new(fine.outputs["Fac"], col.inputs["Fac"])
nt.links.new(col.outputs["Color"], ab.inputs["Base Color"])
nt.links.new(fine.outputs["Fac"], bp.inputs["Height"])
nt.links.new(bp.outputs["Normal"], ab.inputs["Normal"])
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



# ---------------------------------------------------------------- world: a dark evening outside (seen only through the window)
world = bpy.data.worlds.new("world")
scn.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.004, 0.006, 0.012, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0


def wood(name, base, dark, scale=(1.0, 1.0, 1.0), planks=False, rough=0.38):
    """a procedural wood: stretched noise for the grain, and (planks) a brick pattern for the boards' seams"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = 0.15
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = scale
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    gr = nt.nodes.new("ShaderNodeMapping")
    gr.inputs["Scale"].default_value = (2.0, 40.0, 2.0)        # grain runs along X
    nt.links.new(mp.outputs["Vector"], gr.inputs["Vector"])
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 3.0
    nz.inputs["Detail"].default_value = 8.0
    nz.inputs["Distortion"].default_value = 0.6
    nt.links.new(gr.outputs["Vector"], nz.inputs["Vector"])
    cr = nt.nodes.new("ShaderNodeValToRGB")
    cr.color_ramp.elements[0].color = (*dark, 1)
    cr.color_ramp.elements[1].color = (*base, 1)
    nt.links.new(nz.outputs["Fac"], cr.inputs["Fac"])
    col = cr.outputs["Color"]
    if planks:
        br = nt.nodes.new("ShaderNodeTexBrick")
        br.inputs["Scale"].default_value = 1.0
        br.inputs["Brick Width"].default_value = 1.30
        br.inputs["Row Height"].default_value = 0.15
        br.inputs["Mortar Size"].default_value = 0.0018
        br.inputs["Color1"].default_value = (1, 1, 1, 1)
        br.inputs["Color2"].default_value = (0.82, 0.82, 0.82, 1)
        br.inputs["Mortar"].default_value = (0.25, 0.25, 0.25, 1)
        br.offset = 0.37
        nt.links.new(mp.outputs["Vector"], br.inputs["Vector"])
        mul_ = nt.nodes.new("ShaderNodeMix")
        mul_.data_type = "RGBA"
        mul_.blend_type = "MULTIPLY"
        mul_.inputs["Factor"].default_value = 1.0
        nt.links.new(col, mul_.inputs[6])
        nt.links.new(br.outputs["Color"], mul_.inputs[7])
        col = mul_.outputs[2]
    nt.links.new(col, b.inputs["Base Color"])
    return m


def fabric(name, color, sheen=0.4, bumpscale=1400.0):
    m = mat(name, color, rough=0.92, spec=0.25)
    bsdf(m).inputs["Sheen Weight"].default_value = sheen
    bsdf(m).inputs["Sheen Tint"].default_value = (0.8, 0.8, 0.85, 1)
    noise_bump(m, bumpscale, 0.3, 0.0006)
    return m


M.update({
    "floor": wood("floor", (0.30, 0.19, 0.11), (0.17, 0.10, 0.055), planks=True, rough=0.32),
    "walnut": wood("walnut", (0.16, 0.09, 0.05), (0.07, 0.04, 0.022), rough=0.30),
    "oak": wood("oak", (0.36, 0.25, 0.15), (0.22, 0.14, 0.08), rough=0.40),
    "wall": mat("wall", (0.40, 0.37, 0.33), rough=0.9, spec=0.3),
    "wall_tv": mat("wall_tv", (0.16, 0.18, 0.19), rough=0.9, spec=0.3),
    "ceiling": mat("ceiling", (0.6, 0.58, 0.55), rough=0.95),
    "sofa": fabric("sofa", (0.075, 0.085, 0.10)),
    "rug": fabric("rug", (0.30, 0.27, 0.23), sheen=0.6, bumpscale=500.0),
    "curtain": fabric("curtain", (0.33, 0.30, 0.26), sheen=0.3, bumpscale=300.0),
    "brass": mat("brass", (0.55, 0.40, 0.20), rough=0.35, metal=1.0),
    "tv_bezel": mat("tv_bezel", (0.012, 0.012, 0.013), rough=0.3, coat=0.3),
    "tv_back": mat("tv_back", (0.03, 0.03, 0.032), rough=0.6),
    "remote": mat("remote", (0.018, 0.018, 0.02), rough=0.38, coat=0.2),
    "rkey": mat("rkey", (0.045, 0.046, 0.05), rough=0.65),
    "rkey_pwr": mat("rkey_pwr", (0.30, 0.03, 0.03), rough=0.55),
    "rwin": mat("rwin", (0.03, 0.0, 0.004), rough=0.05, coat=1.0, spec=0.8),
    "pot": mat("pot", (0.55, 0.53, 0.50), rough=0.6),
    "leaf": mat("leaf", (0.035, 0.08, 0.03), rough=0.45, coat=0.3),
    "mug": mat("mug", (0.62, 0.60, 0.56), rough=0.25, coat=0.5),
    "book": mat("book", (0.12, 0.20, 0.24), rough=0.7),
    "book2": mat("book2", (0.45, 0.30, 0.15), rough=0.7),
})
shade = mat("shade", (0.85, 0.78, 0.65), rough=0.8, emit=(1.0, 0.72, 0.45), estr=0.9, trans=0.0)
bsdf(shade).inputs["Subsurface Weight"].default_value = 0.0
M["shade"] = shade

# ---------------------------------------------------------------- the room: floor, walls, ceiling, window
X0, X1 = R.ROOM_X
Y0, Y1 = R.ROOM_Y
box("floor", ((X0 + X1) / 2, (Y0 + Y1) / 2, -0.01), (X1 - X0, Y1 - Y0, 0.02), M["floor"])
box("ceiling", ((X0 + X1) / 2, (Y0 + Y1) / 2, R.CEIL + 0.01), (X1 - X0, Y1 - Y0, 0.02), M["ceiling"])
box("wall_tv", (0.0, Y1 + 0.05, R.CEIL / 2), (X1 - X0, 0.1, R.CEIL), M["wall_tv"])
box("wall_back", (0.0, Y0 - 0.05, R.CEIL / 2), (X1 - X0, 0.1, R.CEIL), M["wall"])
box("wall_right", (X1 + 0.05, (Y0 + Y1) / 2, R.CEIL / 2), (0.1, Y1 - Y0, R.CEIL), M["wall"])
# the left wall with a window opening (four pieces round it)
wx, wy, wz, ww, wh = R.WINDOW
for nm, c, s in (("wl_a", (wx - 0.05, (Y0 + wy - ww / 2) / 2, R.CEIL / 2), (0.1, wy - ww / 2 - Y0, R.CEIL)),
                 ("wl_b", (wx - 0.05, (wy + ww / 2 + Y1) / 2, R.CEIL / 2), (0.1, Y1 - wy - ww / 2, R.CEIL)),
                 ("wl_c", (wx - 0.05, wy, (wz - wh / 2) / 2), (0.1, ww, wz - wh / 2)),
                 ("wl_d", (wx - 0.05, wy, (wz + wh / 2 + R.CEIL) / 2), (0.1, ww, R.CEIL - wz - wh / 2))):
    box(nm, c, s, M["wall"])
for k in (-1, 0, 1):                                   # the frame and its mullion
    box(f"wframe_v{k}", (wx - 0.02, wy + k * ww / 2, wz), (0.06, 0.05, wh), M["white"])
for k in (-1, 1):
    box(f"wframe_h{k}", (wx - 0.02, wy, wz + k * wh / 2), (0.06, ww, 0.05), M["white"])
sky = mat("evening", (0, 0, 0), emit=(0.10, 0.17, 0.36), estr=0.9)
box("outside", (wx - 0.6, wy, wz), (0.02, ww + 0.6, wh + 0.6), sky)
for k in (-1, 1):                                       # curtains drawn back either side
    bm = bmesh.new()
    rows = []
    for j in range(2):
        z = 0.02 if j == 0 else R.CEIL - 0.08
        rows.append([bm.verts.new((wx + 0.10 + 0.045 * math.sin(i * 1.3), wy + k * (ww / 2 + 0.08 + i * 0.022), z)) for i in range(18)])
    for i in range(17):
        bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
    ob = make(f"curtain{k}", bm, M["curtain"], smooth=True)
    sd = ob.modifiers.new("solid", "SOLIDIFY")
    sd.thickness = 0.01

# ---------------------------------------------------------------- the rug, the sofa, the coffee table and what is on it
box("rug", (0.05, 0.55, 0.006), (2.6, 1.9, 0.012), M["rug"], bev=0.004)
S = R.SOFA
sy = S["front"] - S["depth"] / 2
box("sofa_base", (S["x"], sy, 0.16), (S["w"], S["depth"], 0.24), M["sofa"], bev=0.03)
for k in (-1, 1):
    box(f"sofa_seat{k}", (S["x"] + k * (S["w"] - 0.36) / 4, sy + 0.05, (0.28 + S["seat"]) / 2 + 0.01),
        ((S["w"] - 0.36) / 2 - 0.01, S["depth"] - 0.16, S["seat"] - 0.28), M["sofa"], bev=0.045, seg=4)
    box(f"sofa_backc{k}", (S["x"] + k * (S["w"] - 0.36) / 4, S["front"] - S["depth"] + 0.16, (S["seat"] + S["back"]) / 2),
        ((S["w"] - 0.36) / 2 - 0.01, 0.20, S["back"] - S["seat"]), M["sofa"], bev=0.06, seg=4)
    box(f"sofa_arm{k}", (S["x"] + k * (S["w"] / 2 - 0.09), sy, S["arm"] / 2), (0.18, S["depth"], S["arm"]), M["sofa"], bev=0.05, seg=4)
box("sofa_back", (S["x"], S["front"] - S["depth"] + 0.05, (S["back"] + 0.04) / 2), (S["w"], 0.12, S["back"] - 0.04), M["sofa"], bev=0.04, seg=3)
for kx in (-1, 1):
    for ky in (0, 1):
        cyl(f"sofa_foot{kx}{ky}", (S["x"] + kx * (S["w"] / 2 - 0.08), S["front"] - 0.06 - ky * (S["depth"] - 0.12), 0.02), 0.02, 0.04, M["walnut"], seg=12)
(tx, ty), (tw, td), th = R.TABLE
box("table_top", (tx, ty, th - 0.02), (tw, td, 0.04), M["walnut"], bev=0.006)
for kx in (-1, 1):
    for ky in (-1, 1):
        cyl(f"table_leg{kx}{ky}", (tx + kx * (tw / 2 - 0.07), ty + ky * (td / 2 - 0.07), (th - 0.04) / 2), 0.018, th - 0.04, M["walnut"], seg=16, r2=0.013)
cyl("mug", (tx - 0.32, ty + 0.10, th + 0.045), 0.040, 0.09, M["mug"], seg=32, bev=0.003)
box("book_a", (tx - 0.12, ty - 0.08, th + 0.012), (0.24, 0.17, 0.024), M["book"], rot_z=math.radians(8), bev=0.002)
box("book_b", (tx - 0.11, ty - 0.07, th + 0.034), (0.21, 0.15, 0.02), M["book2"], rot_z=math.radians(-5), bev=0.002)

# ---------------------------------------------------------------- the TV, its console, a plant, the floor lamp
CX, CY, CZ = R.CONSOLE[0]
cw_, cd_, ch_ = R.CONSOLE[1]
box("console", (CX, CY, CZ + 0.03), (cw_, cd_, ch_ - 0.06), M["oak"], bev=0.006)
for kx in (-1, 1):
    box(f"console_leg{kx}", (CX + kx * (cw_ / 2 - 0.08), CY, 0.015), (0.04, cd_ - 0.06, 0.03), M["walnut"])
for k in range(3):
    box(f"console_gap{k}", (CX - cw_ / 2 + cw_ * (k + 1) / 4, CY - cd_ / 2 - 0.0005, CZ + 0.03), (0.003, 0.002, ch_ - 0.10), M["walnut"])
box("book_c", (CX + 0.55, CY, ch_ + 0.02), (0.22, 0.16, 0.04), M["book"], rot_z=math.radians(4), bev=0.002)
cyl("vase", (CX - 0.62, CY + 0.02, ch_ + 0.11), 0.05, 0.22, M["pot"], seg=32, r2=0.035, bev=0.004)

tv_root = empty("tv_root", R.TV_C)
box("tv_panel", (0.0, 0.0, 0.0), (R.TV_W, R.TV_D, R.TV_H), M["tv_bezel"], tv_root, bev=0.003)
box("tv_box", (0.0, R.TV_D / 2 + 0.02, -0.05), (0.80, 0.04, 0.42), M["tv_back"], tv_root, bev=0.01)
# the screen: a plane just in front of the panel, UV over the lit area
bm = bmesh.new()
uvl = bm.loops.layers.uv.new("UVMap")
hw, hh, yf = R.TVS_W / 2, R.TVS_H / 2, -R.TV_D / 2 - 0.0004
f = bm.faces.new([bm.verts.new(p) for p in ((-hw, yf, -hh), (hw, yf, -hh), (hw, yf, hh), (-hw, yf, hh))])
for l, uvv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
    l[uvl].uv = uvv
tvmat = bpy.data.materials.new("tv_screen")
tvmat.use_nodes = True
tnt = tvmat.node_tree
tsb = tnt.nodes["Principled BSDF"]
tsb.inputs["Base Color"].default_value = (0.004, 0.004, 0.005, 1)
tsb.inputs["Roughness"].default_value = 0.06
tsb.inputs["Coat Weight"].default_value = 0.6
tsb.inputs["Emission Strength"].default_value = 0.0
tvtex = tnt.nodes.new("ShaderNodeTexImage")
tvtex.interpolation = "Cubic"
tnt.links.new(tvtex.outputs["Color"], tsb.inputs["Emission Color"])
tv_screen = make("tv_screen", bm, tvmat, tv_root)
if tv_screen.data.polygons[0].normal.y > 0:
    tv_screen.data.flip_normals()
tv_led_m = mat("tv_led", (0.2, 0.02, 0.02), emit=(1.0, 0.05, 0.03), estr=3.0)
box("tv_led", (0.0, -R.TV_D / 2 - 0.0005, -R.TV_H / 2 + 0.008), (0.003, 0.001, 0.0016), tv_led_m, tv_root)
TV_ON_STRENGTH = 0.95


def set_tv(n):
    path = os.path.join(A.tv, f"{n:05d}.jpg")
    old = tvtex.image
    if old is not None and old.filepath == path:
        return
    tvtex.image = bpy.data.images.load(path)
    if old is not None:
        bpy.data.images.remove(old)


# a plant beside the console (a pot and long leaves)
px_, py_ = CX + cw_ / 2 + 0.32, CY + 0.02
cyl("pot", (px_, py_, 0.17), 0.15, 0.34, M["pot"], seg=40, r2=0.12, bev=0.01)
rnd = random.Random(11)
for i in range(16):
    a = i * 2.4 + rnd.uniform(-0.3, 0.3)
    lean = rnd.uniform(0.25, 0.75)
    L = rnd.uniform(0.35, 0.62)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1.0)
    leaf = make(f"leaf{i}", bm, M["leaf"], smooth=True)
    leaf.scale = (0.035, 0.008, L / 2)
    leaf.rotation_euler = (lean * math.cos(a), lean * math.sin(a), a)
    leaf.location = V((px_, py_, 0.34)) + leaf.rotation_euler.to_matrix() @ V((0, 0, L / 2))

# the floor lamp beside the sofa: a weighted base, a brass pole, a drum shade lit from inside
lx, ly = R.LAMP
cyl("lamp_base", (lx, ly, 0.012), 0.14, 0.024, M["brass"], seg=40, bev=0.004)
cyl("lamp_pole", (lx, ly, 0.75), 0.011, 1.45, M["brass"], seg=16)
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=False, segments=48, radius1=0.24, radius2=0.20, depth=0.30, matrix=Matrix.Translation((lx, ly, 1.47)))
ob = make("lamp_shade", bm, M["shade"], smooth=True)
ob.modifiers.new("solid", "SOLIDIFY").thickness = 0.004
ld = bpy.data.lights.new("lamp_bulb", "POINT")
ld.energy = 70.0
ld.color = (1.0, 0.70, 0.42)
ld.shadow_soft_size = 0.06
link(bpy.data.objects.new("lamp_bulb", ld)).location = (lx, ly, 1.44)

# ---------------------------------------------------------------- the TV's remote: on the table, then in the left hand
remote = empty("remote_root")
remote.rotation_mode = "QUATERNION"
rb = prism("remote_body", rrect(R.REM_W, R.REM_L, R.REM_W * 0.42, seg=10), -R.REM_T / 2, R.REM_T / 2, M["remote"], M["remote"], remote)
bevel(rb, 0.0045, 4, angle=50)
for name, kx, ky, kw, kh, shape in R.REM_KEYS:
    o = rrect(kw, kh, min(kw, kh) / 2 - 0.0001, seg=6)
    kb = prism("rkey_" + name, [(x + kx, y + ky) for x, y in o], R.REM_T / 2 - 0.0005, R.REM_T / 2 + R.REM_KEY_H,
               M["rkey_pwr"] if name == "power" else M["rkey"], M["rkey"], remote)
    bevel(kb, 0.0005, 2, angle=50)
    if name == "power":
        remote_power_key = kb
bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=1.0)
win = make("remote_window", bm, M["rwin"], remote, smooth=True)
win.scale = (R.REM_W * 0.32, 0.004, R.REM_T * 0.30)
win.location = (0.0, R.REM_L / 2 - 0.0025, 0.0)
REM_TABLE_M = (Matrix.Translation((R.REMOTE_TABLE[0], R.REMOTE_TABLE[1], R.TABLE[2] + R.REM_T / 2 + 0.0004))
               @ Matrix.Rotation(R.REMOTE_TABLE[2], 4, "Z"))
remote.matrix_world = REM_TABLE_M

def disc(name, c, r, material, parent, r_in=0.0, seg=48, z=0.0):
    bm = bmesh.new()
    if r_in > 0:
        outer = [bm.verts.new((c[0] + r * math.cos(2 * math.pi * k / seg), c[1] + r * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)]
        inner = [bm.verts.new((c[0] + r_in * math.cos(2 * math.pi * k / seg), c[1] + r_in * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)]
        for k in range(seg):
            bm.faces.new((outer[k], outer[(k + 1) % seg], inner[(k + 1) % seg], inner[k]))
    else:
        bm.faces.new([bm.verts.new((c[0] + r * math.cos(2 * math.pi * k / seg), c[1] + r * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = make(name, bm, material, parent)
    if ob.data.polygons[0].normal.z < 0:
        ob.data.flip_normals()
    return ob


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
# the screen: rounded rect on the glass, UV over its box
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
make("phone_screen", bm, screen_mat, phone).visible_diffuse = False     # its light on the thumb is screen_spill's
# USB-C receptacle, speaker holes, camera bump, buttons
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
U = BOARD["uv"]
def board_uv(x, y):
    return ((U["CX"] - x / U["K"] - U["MINX"]) / (U["MAXX"] - U["MINX"]), 1 - (U["YE"] + y / U["K"] - U["MINY"]) / (U["MAXY"] - U["MINY"]))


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
if LINK:      # the Link's parts take their colour from the photo straight above them (tex_link.py), their finish by kind
    def photo_mat(name, rough, metal=0.0, coat=0.0):
        m = mat(name, (0.5, 0.5, 0.5), rough=rough, metal=metal, coat=coat)
        tc = m.node_tree.nodes.new("ShaderNodeTexCoord")
        tc.object = board                                   # board-frame metres -> the colour map's uv (U, linear)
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
    KIND.update({"e07pcb": photo_mat("link_e07pcb", 0.45), "e07": photo_mat("link_can", 0.3, metal=0.55),
                 "ant": photo_mat("link_ant", 0.4, coat=0.3), "hdr": photo_mat("link_hdr", 0.55), "hdrh": photo_mat("link_hdrh", 0.55),
                 "usbc": photo_mat("link_usbc", 0.28, metal=0.8), "sw": photo_mat("link_sw", 0.3, metal=0.7),
                 "irrx": photo_mat("link_irrx", 0.35), "irled": photo_mat("link_irled", 0.2, coat=0.6),
                 "sot": photo_mat("link_sot", 0.5), "qfn": photo_mat("link_qfn", 0.5), "res": photo_mat("link_res", 0.5)})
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
    if k in ("cap", "res", "ind") and p["l"] < 0.003:      # tinned ends on the chip passives
        for s in (-1, 1):
            ex = p["x"] + s * math.cos(p["rot"]) * (p["l"] / 2 - p["l"] * 0.09)
            ey = p["y"] + s * math.sin(p["rot"]) * (p["l"] / 2 - p["l"] * 0.09)
            box(f"end_{p['ref']}_{s}", (ex, ey, p["h"] / 2), (p["l"] * 0.18, p["w"] * 1.02, p["h"] * 1.02), M["tin"], board, rot_z=p["rot"])
    if k == "irled":       # the emitter's lens
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.0013, matrix=Matrix.Translation((p["x"], p["y"], p["h"])))
        irled_mat = mat("irled_glow", (0.10, 0.06, 0.16), rough=0.05, coat=1.0, spec=0.8, emit=(0.62, 0.30, 1.0), estr=0.0)
        make("irled_dome", bm, irled_mat, board, smooth=True)
        IRLED_P = (p["x"], p["y"], p["h"] + 0.0013)
    if k == "irrx":        # the receiver's window
        IRRX_P = (p["x"], p["y"], p["h"])
        if not LINK:       # (the Link's lens dome is built below)
            cyl("irrx_win", (p["x"], p["y"], p["h"]), 0.0011, 0.0001, M["irdome"], board, seg=24)
    if k == "sw":          # the slide's knob at the board edge
        box("sw_knob", (p["x"] - 0.0022, p["y"], p["h"] * 0.55), (0.0014, 0.0016, 0.0011), M["knob"], board, bev=0.0002)
    if k == "ant":         # silver terminations at both ends of its long axis
        ux, uy = math.cos(p["rot"]), math.sin(p["rot"])
        for s in (-1, 1):
            box(f"ant_end{s}", (p["x"] + s * ux * (p["l"] / 2 - 0.0008), p["y"] + s * uy * (p["l"] / 2 - 0.0008), p["h"] / 2),
                (0.0016, p["w"] * 1.02, p["h"] * 1.02), M["tin"], board, rot_z=p["rot"])
# the USB-C plug (pose D, rig_ir.PLUG_*, ported from scene_tesla.py): a vertical plug standing on the top face near the USB end, its axis the
# board's normal, its wide side across the board's width X: a solder flange, the shell collar that stays outside the
# phone, the tongue that goes into the port.
def stadium_prism(name, w, h, z0, z1, material, parent, cx=R.PLUG_X, cy=R.PLUG_Y):
    """a stadium w (along board X) x h (along board Y) centred on (cx, cy), from z0 to z1"""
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


PLUG_TIP = R.PLUG_COLLAR + R.GAP + R.PLUG_IN
box("plug_flange", (R.PLUG_X, R.PLUG_Y, 0.0002), (0.0108, 0.0044, 0.0004), M["steel"], board, bev=0.0001)
stadium_prism("plug_body", 0.0092, 0.0032, 0.0, R.PLUG_BODY, M["steel"], board)
stadium_prism("plug_tongue", R.PLUG_W, R.PLUG_T, R.PLUG_BODY - 0.0002, PLUG_TIP, M["steel"], board)
stadium_prism("plug_mouth", 0.0066, 0.0011, PLUG_TIP - 0.0002, PLUG_TIP + 0.00005, M["port_hole"], board)

if LINK:      # the receiver's black lens dome, the white power LED lit (the Link has power all film), the clear case
    import struct
    dx_, dy_, dz_, dr_ = BOARD["rig"]["irrx_dome"]
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=dr_, matrix=Matrix.Translation((dx_, dy_, dz_)))
    make("irrx_dome", bm, mat("irrx_lens", (0.012, 0.012, 0.014), rough=0.08, coat=1.0, spec=0.8), board, smooth=True)
    IRRX_P = tuple(BOARD["rig"]["irrx"])                    # the remote is aimed at the dome's top
    if BOARD["rig"]["status"] in led_mats:
        bsdf(led_mats[BOARD["rig"]["status"]]).inputs["Emission Strength"].default_value = 2.5
    # the case (tex_link.py copies EMWAVER_LINK_CASE.stl, mm, and gives the matrix into the board frame): clear resin
    raw = open(os.path.join(A.tex, BOARD["case"]["stl"]), "rb").read()
    CM = Matrix(BOARD["case"]["matrix"])
    bm = bmesh.new()
    for i in range(struct.unpack("<I", raw[80:84])[0]):
        v = struct.unpack("<9f", raw[96 + 50 * i:132 + 50 * i])
        bm.faces.new([bm.verts.new(CM @ V(v[k:k + 3])) for k in (0, 3, 6)])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.000002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    case_m = mat("case", (0.97, 0.98, 1.0), rough=0.05, trans=1.0, spec=0.5)
    bsdf(case_m).inputs["IOR"].default_value = 1.5
    case = make("case", bm, case_m, board, smooth=True)
    case.modifiers.new("edges", "EDGE_SPLIT").split_angle = math.radians(35)


# ---------------------------------------------------------------- IR made visible: a soft violet halo and ring at an emitter
# IR is invisible; a small camera-facing disc draws a gaussian core and one ring leaving it (radius and strengths set per
# frame), at the board's IR LED when the app sends and, fainter, at the remote's window when its key is pressed.
def halo(name, size):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for nd in list(nt.nodes):
        nt.nodes.remove(nd)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tcn = nt.nodes.new("ShaderNodeTexCoord")
    vl = nt.nodes.new("ShaderNodeVectorMath")
    vl.operation = "LENGTH"
    nt.links.new(tcn.outputs["Object"], vl.inputs[0])
    vals = {}
    for k in ("core", "core_r", "ring", "ring_r"):
        vals[k] = nt.nodes.new("ShaderNodeValue")
        vals[k].outputs[0].default_value = 0.0

    def gauss(center, width_node_or_val, amp):
        d = nt.nodes.new("ShaderNodeMath"); d.operation = "SUBTRACT"
        nt.links.new(vl.outputs["Value"], d.inputs[0])
        if center is None:
            d.inputs[1].default_value = 0.0
        else:
            nt.links.new(center.outputs[0], d.inputs[1])
        q = nt.nodes.new("ShaderNodeMath"); q.operation = "DIVIDE"
        nt.links.new(d.outputs[0], q.inputs[0])
        if isinstance(width_node_or_val, float):
            q.inputs[1].default_value = width_node_or_val
        else:
            nt.links.new(width_node_or_val.outputs[0], q.inputs[1])
        s2 = nt.nodes.new("ShaderNodeMath"); s2.operation = "MULTIPLY"
        nt.links.new(q.outputs[0], s2.inputs[0]); nt.links.new(q.outputs[0], s2.inputs[1])
        ng = nt.nodes.new("ShaderNodeMath"); ng.operation = "MULTIPLY"; ng.inputs[1].default_value = -1.0
        nt.links.new(s2.outputs[0], ng.inputs[0])
        ex = nt.nodes.new("ShaderNodeMath"); ex.operation = "EXPONENT"
        nt.links.new(ng.outputs[0], ex.inputs[0])
        am = nt.nodes.new("ShaderNodeMath"); am.operation = "MULTIPLY"
        nt.links.new(ex.outputs[0], am.inputs[0]); nt.links.new(amp.outputs[0], am.inputs[1])
        return am
    a = gauss(None, vals["core_r"], vals["core"])
    b = gauss(vals["ring_r"], size * 0.05, vals["ring"])
    ad = nt.nodes.new("ShaderNodeMath"); ad.operation = "ADD"
    nt.links.new(a.outputs[0], ad.inputs[0]); nt.links.new(b.outputs[0], ad.inputs[1])
    cl = nt.nodes.new("ShaderNodeMath"); cl.operation = "MINIMUM"; cl.inputs[1].default_value = 1.0
    nt.links.new(ad.outputs[0], cl.inputs[0])
    st = nt.nodes.new("ShaderNodeMath"); st.operation = "MULTIPLY"; st.inputs[1].default_value = 4.0
    nt.links.new(ad.outputs[0], st.inputs[0])
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.62, 0.32, 1.0, 1)
    nt.links.new(st.outputs[0], em.inputs["Strength"])
    tr_ = nt.nodes.new("ShaderNodeBsdfTransparent")
    mx = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(cl.outputs[0], mx.inputs["Fac"])
    nt.links.new(tr_.outputs[0], mx.inputs[1])
    nt.links.new(em.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], out.inputs["Surface"])
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=size)
    ob = make(name, bm, m)
    for attr in ("visible_diffuse", "visible_shadow", "visible_transmission", "visible_volume_scatter", "visible_glossy"):
        setattr(ob, attr, False)
    ob.hide_render = True
    return ob, vals


IR_HALO, IR_V = halo("ir_halo", 0.05)
REM_HALO, REM_V = halo("remote_halo", 0.04)
ir_ld = bpy.data.lights.new("ir_light", "POINT")
ir_ld.color = (0.62, 0.32, 1.0)
ir_ld.shadow_soft_size = 0.002
ir_ld.energy = 0.0
ir_light = link(bpy.data.objects.new("ir_light", ir_ld), board)
ir_light.visible_glossy = False         # its point would show as a violet dot reflected in the glass
ir_light.location = (IRLED_P[0], IRLED_P[1], IRLED_P[2] + 0.004)
bl_, br_, _ = frame_matrix(R.board_seated()).decompose()
board.location, board.rotation_quaternion = bl_, br_


def pulse(t, starts, length):
    """(core, ring radius 0..1, ring strength) of the IR pulse train sent at the given start times"""
    core, ring_u, ring_a = 0.0, 0.0, 0.0
    for s in starts:
        x = t - s
        if 0 <= x < length + 0.5:
            on = min(1.0, x / 0.03) * (1.0 - R.lin(x, length - 0.05, length + 0.12))
            flick = 0.82 + 0.18 * math.sin(x * 140.0) * math.sin(x * 61.0)
            core = max(core, on * flick)
            u = x / (length + 0.5)
            if u > ring_u * 0.999 or ring_a == 0:
                ring_u, ring_a = u, 0.8 * (1 - u) ** 1.5 * min(1.0, x / 0.05)
    return core, ring_u, ring_a

# ---------------------------------------------------------------- hands: metaball families, posed in the phone frame
def mb_radius(r_vis, s):
    """Blender's metaball field is s * (1 - d^2/r^2)^3 against threshold 0.6: the radius whose surface is at r_vis"""
    return r_vis / math.sqrt(1 - (0.6 / s) ** (1 / 3))


RES = 0.0009


class Hand:
    """one hand: a metaball object per family (palm, each finger, thumb; the same name prefix never merges across
    hands), nails, and a sleeve on its own root that follows the wrist. Everything is a child of the phone root."""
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
    """((hand frame, families, nails, forearm), ...) for the right and left hands at t, all in the phone frame, and the
    remote's frame (phone frame)"""
    rhf, _ = R.right_hand_frame(t, TAPS)
    rp = R.right_hand_pose(t, TAPS)
    famR, nR, _, _ = R.hand_elements(rhf, rp, "R")
    rf = R.remote_frame(t, T, RX)
    lhf, lp = R.left_hand(t, T, rf)
    famL, nL, _, _ = R.hand_elements(lhf, lp, "L")
    return (rhf, famR, nR, rp["forearm"]), (lhf, famL, nL, lp["forearm"]), rf


RX = R.board_point(IRRX_P)
RH, LH = Hand("R"), Hand("L")
(rhf0, famR0, nR0, rfa0), (lhf0, famL0, nL0, lfa0), _ = hand_states(T["remotePress"])
RH.build(famR0, nR0)
LH.build(famL0, nL0)


def sleeve(hand):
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
    ob = make("sleeve_" + hand.side, bm, M["sleeve"], hand.sleeve_root, smooth=True)
    sm = ob.modifiers.new("solid", "SOLIDIFY")
    sm.thickness = 0.003
    sv = ob.modifiers.new("subsurf", "SUBSURF")
    sv.levels = 1
    sv.render_levels = 2
    hand.objects.append(ob)


sleeve(RH)
sleeve(LH)
RH.place_sleeve(rhf0, rfa0)
LH.place_sleeve(lhf0, lfa0)


def ancestors(o):
    while o is not None:
        yield o
        o = o.parent


# what belongs to the person (hidden in the establishing shot: nobody there yet); the left hand while it has no remote
PERSON = [o for o in coll.objects if phone in ancestors(o)]
LEFT = set(LH.objects) | {o for o in coll.objects if LH.sleeve_root in ancestors(o)}
print("person objects", len(PERSON), "left hand objects", len(LEFT))


# ---------------------------------------------------------------- lights (the floor lamp is built with the room)
def area(name, loc, aim, size, power, color=(1, 1, 1), glossy=True, shape="DISK", size_y=None):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = shape
    ld.size = size
    if size_y:
        ld.size_y = size_y
    ld.energy = power
    ld.color = color
    ob = link(bpy.data.objects.new(name, ld))
    ob.location = loc
    d = V(aim) - V(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
    ob.visible_glossy = glossy
    return ob


# the evening through the window: a cool soft light across the room
area("window_light", (R.WINDOW[0] + 0.05, R.WINDOW[1], R.WINDOW[2]), (0.5, R.WINDOW[1], 0.6), 1.4, 22.0, (0.45, 0.60, 1.0), glossy=False)
# a dimmed warm ceiling light far back (the room is never black)
area("ceiling_fill", (0.6, -1.6, R.CEIL - 0.05), (0.3, 0.5, 0.0), 1.2, 30.0, (1.0, 0.80, 0.60), glossy=False)
# a dim warm fill on the hands (the lamp beside them is the key)
area("fill_hands", tuple(PF.p((0.12, -0.06, 0.45))), tuple(PF.o), 0.5, 2.0, (1.0, 0.85, 0.72), glossy=False)
# the TV's light on the room when it is on (its screen also lights the room as a mesh light); colour from the picture
tv_light = area("tv_light", (R.TV_C[0], R.TV_C[1] - 0.05, R.TV_C[2]), (R.TV_C[0], 0.0, R.TV_C[2] - 0.4), R.TVS_W, 0.0,
                glossy=False, shape="RECTANGLE", size_y=R.TVS_H)
# the phone's own light on the thumb and the board
pl = bpy.data.lights.new("screen_spill", "AREA")
pl.shape = "RECTANGLE"
pl.size, pl.size_y = R.SCR_W * 0.8, R.SCR_H * 0.6
pl.energy = 0.04          # close to the thumb: more burns its pad white
pl.color = (0.55, 0.75, 1.0)
spill = link(bpy.data.objects.new("screen_spill", pl), phone)
spill.location = (0, -0.02, R.PH_T / 2 + 0.004)
spill.rotation_euler = (math.pi, 0, 0)
spill.visible_camera = False
spill.visible_glossy = False

# ---------------------------------------------------------------- camera
KEYS = R.shots(A.aspect, PF, T, TAPS, RX, FPS)
cd = bpy.data.cameras.new("cam")
cd.sensor_width = 36
cd.clip_start = 0.01
cd.dof.use_dof = True
cam = link(bpy.data.objects.new("cam", cd))
scn.camera = cam
aim = empty("aim")
tr = cam.constraints.new("TRACK_TO")
tr.target = aim
tr.track_axis = "TRACK_NEGATIVE_Z"
tr.up_axis = "UP_Y"
tr.use_target_z = True              # the roll follows the aim empty's Z, set per frame from the shot's up vector
aim.rotation_mode = "QUATERNION"
for h_ in (IR_HALO, REM_HALO):           # the halos face the camera
    c_ = h_.constraints.new("TRACK_TO")
    c_.target = cam
    c_.track_axis = "TRACK_Z"
    c_.up_axis = "UP_Y"



# ---------------------------------------------------------------- the state at time t
def handheld(t):
    """a slow breath of hand movement on the phone (a few tenths of a degree, under a millimetre)"""
    a = 0.0045 * math.sin(t * 0.9) + 0.0025 * math.sin(t * 2.3 + 1.0)
    b = 0.0035 * math.sin(t * 1.3 + 2.0) + 0.0020 * math.sin(t * 3.1)
    d = V((0.0006 * math.sin(t * 1.1), 0.0008 * math.sin(t * 0.7 + 0.5), 0.0006 * math.sin(t * 1.7)))
    return Matrix.Translation(PM0.to_3x3() @ d) @ PM0 @ Matrix.Rotation(a, 4, "X") @ Matrix.Rotation(b, 4, "Y")


SEND_LEN = CFG["send"]["length"]


def state(t, n):
    present = t >= T["shot2"]
    in_hand = T["remoteIn"][0] <= t <= T["remoteOut"][1]
    for o in PERSON:
        o.hide_render = (not present) or (o in LEFT and not in_hand)
    pm = handheld(t)
    loc, rot, _ = pm.decompose()
    phone.location, phone.rotation_quaternion = loc, rot
    (rhf, famR, nR, rfa), (lhf, famL, nL, lfa), rf = hand_states(t)
    RH.set(famR, nR)
    RH.place_sleeve(rhf, rfa)
    if in_hand:
        LH.set(famL, nL)
        LH.place_sleeve(lhf, lfa)
        remote.matrix_world = pm @ frame_matrix(rf)
    else:
        remote.matrix_world = REM_TABLE_M
    # the remote's power key goes down under the thumb
    kp = math.exp(-((t - T["remotePress"]) / 0.10) ** 4) if in_hand else 0.0
    remote_power_key.location = (0.0, 0.0, -0.0009 * kp)
    # the board's IR LED: a violet pulse each time the app sends
    core, ru, ra = pulse(t, SENDS, SEND_LEN)
    bsdf(irled_mat).inputs["Emission Strength"].default_value = 9.0 * core
    ir_ld.energy = 0.05 * core
    IR_HALO.hide_render = core <= 0.001 and ra <= 0.001
    IR_HALO.location = board.matrix_world @ V(IRLED_P)
    IR_V["core"].outputs[0].default_value = 0.55 * core
    IR_V["core_r"].outputs[0].default_value = 0.0035
    IR_V["ring"].outputs[0].default_value = ra
    IR_V["ring_r"].outputs[0].default_value = 0.004 + 0.020 * (1 - (1 - ru) ** 2)
    # the remote's own IR, fainter
    c2, u2, a2 = pulse(t, [T["remotePress"] - 0.02] if in_hand else [], 0.22)
    REM_HALO.hide_render = c2 <= 0.001 and a2 <= 0.001
    REM_HALO.location = remote.matrix_world @ V((0.0, R.REM_L / 2, 0.0))
    REM_V["core"].outputs[0].default_value = 0.30 * c2
    REM_V["core_r"].outputs[0].default_value = 0.003
    REM_V["ring"].outputs[0].default_value = 0.5 * a2
    REM_V["ring_r"].outputs[0].default_value = 0.004 + 0.016 * (1 - (1 - u2) ** 2)
    # the TV: off (a dark glossy panel, its red standby dot) until it is turned on, then its picture and light
    on = t >= T["tvOn"][0]
    set_tv(n)
    tsb.inputs["Emission Strength"].default_value = TV_ON_STRENGTH if on else 0.0
    bsdf(tv_led_m).inputs["Emission Strength"].default_value = 0.0 if on else 3.0
    mc = TVM.get(n, [0, 0, 0])
    lum = 0.2126 * mc[0] + 0.7152 * mc[1] + 0.0722 * mc[2]
    tv_light.data.energy = 10.0 * lum if on else 0.0
    if lum > 0.001:
        tv_light.data.color = tuple(min(1.0, c / max(mc) if max(mc) > 0 else 1.0) for c in mc)
    # camera
    c, a, fst, lens, fp, up = R.cam_at(KEYS, t)
    if A.debugcam:
        v = [float(s) for s in A.debugcam.split(",")]
        c, a, lens, fp = PF.p(tuple(v[0:3])), PF.p(tuple(v[3:6])), v[6], PF.p(tuple(v[3:6]))
    cam.location = c
    aim.location = a
    aim.rotation_quaternion = V(up).to_track_quat("Z", "Y")
    cd.dof.aperture_fstop = fst
    cd.lens = lens
    cd.dof.focus_distance = (V(fp) - V(c)).length

def set_frame(n):
    scn.frame_set(n)
    set_screen(n)
    state(tof(n), n)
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
        print(f"frame {n} {A.aspect} {(time.time() - t_start) / done:.1f} s/frame", flush=True)
    print("all frames", f0, f1, "done", flush=True)
