"""The garage film's set, exec'd by scene_garage.py into its namespace (mat, bsdf, box, cyl, make, link, empty, R, M...):
the house front (cladding, a lit window, eaves, wall lights), the driveway and lawn, the sectional garage door (panels on
R.track) and the garage inside (floor, walls, shelving, workbench, the opener and its lights). Defines DOOR_PANELS,
SCONCES, INSIDE_LIGHTS (lights and emitters switched on at t.lightOn), DOOR_C."""

# ---------------------------------------------------------------- materials of the set
def grooved(m, axis, period, width, strength, dist=0.002):
    """grooves across a material every `period` m along an object axis (0 x, 1 y, 2 z), as a bump"""
    nt = m.node_tree
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sp = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Object"], sp.inputs["Vector"])
    mu = nt.nodes.new("ShaderNodeMath"); mu.operation = "MULTIPLY"; mu.inputs[1].default_value = 1.0 / period
    nt.links.new(sp.outputs[axis], mu.inputs[0])
    fr = nt.nodes.new("ShaderNodeMath"); fr.operation = "FRACT"
    nt.links.new(mu.outputs[0], fr.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHSTEP"
    mr.inputs["From Min"].default_value = 0.0
    mr.inputs["From Max"].default_value = width / period
    mr.inputs["To Min"].default_value = 0.0
    mr.inputs["To Max"].default_value = 1.0
    nt.links.new(fr.outputs[0], mr.inputs["Value"])
    bp = nt.nodes.new("ShaderNodeBump")
    bp.inputs["Strength"].default_value = strength
    bp.inputs["Distance"].default_value = dist
    nt.links.new(mr.outputs["Result"], bp.inputs["Height"])
    nt.links.new(bp.outputs["Normal"], bsdf(m).inputs["Normal"])
    return m


def tinted(m, scale, c0, c1, detail=4.0):
    """a noise-driven colour variation between c0 and c1 (object space)"""
    nt = m.node_tree
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nz = nt.nodes.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = scale
    nz.inputs["Detail"].default_value = detail
    rp = nt.nodes.new("ShaderNodeValToRGB")
    rp.color_ramp.elements[0].color = (*c0, 1)
    rp.color_ramp.elements[1].color = (*c1, 1)
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    nt.links.new(nz.outputs["Fac"], rp.inputs["Fac"])
    nt.links.new(rp.outputs["Color"], bsdf(m).inputs["Base Color"])
    return m


S = {
    "clad": grooved(tinted(mat("clad", (0.50, 0.49, 0.46), rough=0.7), 3.0, (0.46, 0.45, 0.42), (0.54, 0.53, 0.50)), 2, 0.16, 0.012, 0.6),
    "trim": mat("trim", (0.80, 0.80, 0.78), rough=0.45),
    "fascia": mat("fascia", (0.06, 0.06, 0.065), rough=0.5),
    "roof": tinted(mat("roof", (0.05, 0.05, 0.055), rough=0.8), 6.0, (0.035, 0.035, 0.04), (0.07, 0.068, 0.07)),
    "door": grooved(mat("door", (0.055, 0.060, 0.066), rough=0.38, metal=0.35, coat=0.3, coat_rough=0.2), 1, 0.1817, 0.010, 0.8, 0.003),
    "door_in": mat("door_in", (0.55, 0.55, 0.53), rough=0.5),
    "seal": mat("seal", (0.01, 0.01, 0.01), rough=0.8),
    "concrete": tinted(mat("concrete", (0.30, 0.29, 0.27), rough=0.75), 1.6, (0.20, 0.195, 0.185), (0.33, 0.32, 0.30), 6.0),
    "joint": mat("joint", (0.05, 0.05, 0.05), rough=0.9),
    "lawn": tinted(mat("lawn", (0.03, 0.05, 0.02), rough=0.95), 4.0, (0.018, 0.030, 0.012), (0.040, 0.062, 0.025)),
    "leaf": tinted(mat("leaf", (0.03, 0.05, 0.02), rough=0.7), 25.0, (0.012, 0.028, 0.010), (0.035, 0.065, 0.025)),
    "inwall": tinted(mat("inwall", (0.62, 0.61, 0.58), rough=0.85), 2.0, (0.56, 0.55, 0.52), (0.66, 0.65, 0.62)),
    "infloor": tinted(mat("infloor", (0.38, 0.37, 0.35), rough=0.45), 1.2, (0.30, 0.29, 0.27), (0.42, 0.41, 0.39), 5.0),
    "steel": mat("set_steel", (0.45, 0.45, 0.47), rough=0.4, metal=1.0),
    "rail": mat("rail", (0.55, 0.56, 0.58), rough=0.35, metal=1.0),
    "wood": tinted(mat("wood", (0.45, 0.30, 0.17), rough=0.6), 8.0, (0.38, 0.25, 0.14), (0.52, 0.36, 0.21)),
    "peg": mat("peg", (0.55, 0.42, 0.28), rough=0.75),
    "black": mat("set_black", (0.02, 0.02, 0.022), rough=0.45),
    "glass_dark": mat("glass_dark", (0.01, 0.012, 0.015), rough=0.05, coat=1.0),
}
BOX_COLS = [(0.42, 0.30, 0.18), (0.36, 0.26, 0.16), (0.12, 0.25, 0.45), (0.50, 0.12, 0.10), (0.08, 0.08, 0.09), (0.55, 0.55, 0.52), (0.20, 0.35, 0.22)]
BOXM = [mat(f"bin{i}", c, rough=0.55 if i in (2, 3, 6) else 0.8) for i, c in enumerate(BOX_COLS)]

W0, W1 = -7.5, 7.5                 # the front wall's extent in x
WALL_TOP = 3.05
OW, OH, WT = R.OPEN_W, R.OPEN_H, R.WALL_T

# ---------------------------------------------------------------- ground: street asphalt far, lawn, driveway, the floor inside
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=60.0)
make("ground", bm, M["asphalt"])
box("lawn_l", ((W0 - 2.0 - 2.0) / 2, -6.5, 0.006), (W0 * -1 - 2.0 + 2.0 + 4.0, 13.0, 0.012), S["lawn"])
box("lawn_r", ((W1 + 2.0 + 2.0) / 2, -6.5, 0.006), (W1 - 2.0 + 4.0, 13.0, 0.012), S["lawn"])
DW = 3.4                                   # driveway width
box("drive", (0.0, -6.5, 0.01), (DW + 0.6, 13.0, 0.02), S["concrete"])
for yj in (-2.6, -5.2, -7.8, -10.4):
    box(f"joint{yj}", (0.0, yj, 0.0205), (DW + 0.6, 0.012, 0.002), S["joint"])
box("joint_mid", (0.0, -6.5, 0.0205), (0.012, 13.0, 0.002), S["joint"])
# a path to the front door on the left, and the kerb far out
box("path", (-4.6, -3.0, 0.011), (1.2, 6.0, 0.022), S["concrete"])
x0, x1, D, H = R.ROOM
box("infloor", ((x0 + x1) / 2, D / 2, 0.005), (x1 - x0, D, 0.01), S["infloor"])

# ---------------------------------------------------------------- the front wall round the opening, trim, eaves, roof
box("wall_l", ((W0 - OW / 2) / 2, WT / 2, WALL_TOP / 2), (-OW / 2 - W0, WT, WALL_TOP), S["clad"])
box("wall_r", ((W1 + OW / 2) / 2, WT / 2, WALL_TOP / 2), (W1 - OW / 2, WT, WALL_TOP), S["clad"])
box("header", (0.0, WT / 2, (OH + WALL_TOP) / 2), (OW, WT, WALL_TOP - OH), S["clad"])
TRIM = 0.11
box("trim_l", (-OW / 2 - TRIM / 2, -0.012, OH / 2 + TRIM / 4), (TRIM, 0.024, OH + TRIM / 2), S["trim"], bev=0.003)
box("trim_r", (OW / 2 + TRIM / 2, -0.012, OH / 2 + TRIM / 4), (TRIM, 0.024, OH + TRIM / 2), S["trim"], bev=0.003)
box("trim_t", (0.0, -0.012, OH + TRIM / 2), (OW + 2 * TRIM, 0.024, TRIM), S["trim"], bev=0.003)
for nm, sx in (("jamb_l", -1), ("jamb_r", 1)):            # the jambs' faces inside the opening
    box(nm, (sx * (OW / 2 - 0.006), WT / 2, OH / 2), (0.012, WT, OH), S["trim"])
box("jamb_t", (0.0, WT / 2, OH - 0.006), (OW, WT, 0.012), S["trim"])
box("soffit", (0.0, -0.30, WALL_TOP + 0.02), (W1 - W0 + 0.8, 0.62, 0.04), S["trim"])
box("fascia", (0.0, -0.61, WALL_TOP + 0.03), (W1 - W0 + 0.8, 0.04, 0.24), S["fascia"])
cyl("gutter", (0.0, -0.68, WALL_TOP + 0.10), 0.06, W1 - W0 + 0.8, S["fascia"], axis="X", seg=24)
rf = box("roof", (0.0, 0.0, 0.0), (W1 - W0 + 0.8, 4.6, 0.10), S["roof"])
rf.rotation_euler = (math.radians(26), 0, 0)
rf.location = (0.0, 1.35, WALL_TOP + 1.12)
box("downpipe", (W1 - 0.25, -0.08, WALL_TOP / 2), (0.08, 0.08, WALL_TOP), S["fascia"])
# a lit window on the house to the left (curtained, warm), its sill and frame
WX, WZ, WW, WH = -4.7, 1.55, 1.5, 1.25
box("win_frame", (WX, -0.01, WZ), (WW + 0.16, 0.04, WH + 0.16), S["trim"], bev=0.004)
win_glow = mat("win_glow", (1, 1, 1), emit=(1.0, 0.72, 0.42), estr=2.2)
tinted(win_glow, 3.0, (0.9, 0.7, 0.5), (1.0, 0.8, 0.6))
box("win_pane", (WX, -0.032, WZ), (WW, 0.004, WH), win_glow)
box("win_glass", (WX, -0.036, WZ), (WW, 0.002, WH), S["glass_dark"])
S["glass_dark"].node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = 0.25
box("win_mull", (WX, -0.04, WZ), (0.04, 0.012, WH), S["trim"])
box("win_sill", (WX, -0.07, WZ - WH / 2 - 0.05), (WW + 0.3, 0.14, 0.05), S["trim"], bev=0.005)
wl = bpy.data.lights.new("win_light", "AREA")
wl.size, wl.energy, wl.color = 1.3, 60.0, (1.0, 0.72, 0.45)
wo = link(bpy.data.objects.new("win_light", wl))
wo.location = (WX, -0.05, WZ)
wo.rotation_euler = (math.radians(90), 0, 0)         # facing -y, out of the house
wo.visible_camera = False

# ---------------------------------------------------------------- shrubs along the front
rnd = random.Random(2026)
bm = bmesh.new()
for xs in list(-2.0 - k * 0.55 for k in range(4)) + list(2.0 + k * 0.6 for k in range(5)):
    if -5.4 < xs < -4.0:
        continue
    r = rnd.uniform(0.28, 0.42)
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=r,
                               matrix=Matrix.Translation((xs + rnd.uniform(-0.1, 0.1), -0.45 + rnd.uniform(-0.1, 0.1), r * 0.7))
                               @ Matrix.Diagonal((1.0, 0.9, 0.85, 1)))
for v in bm.verts:
    v.co += v.normal * rnd.uniform(-0.03, 0.03)
shr = make("shrubs", bm, S["leaf"], smooth=True)
noise_bump(S["leaf"], 40.0, 0.6, 0.01)

# ---------------------------------------------------------------- wall lights: a black lantern, a frosted warm glass, a point light
SCONCES = []
lantern_glass = mat("lantern_glass", (1, 1, 1), rough=0.3, emit=(1.0, 0.70, 0.40), estr=14.0)
for sx in (-1, 1):
    x = sx * R.SCONCE_X
    box(f"sc_plate{sx}", (x, -0.012, R.SCONCE_Z), (0.12, 0.024, 0.22), S["black"], bev=0.004)
    box(f"sc_arm{sx}", (x, -0.06, R.SCONCE_Z + 0.06), (0.03, 0.08, 0.03), S["black"])
    box(f"sc_cap{sx}", (x, -0.12, R.SCONCE_Z + 0.10), (0.17, 0.17, 0.03), S["black"], bev=0.005)
    box(f"sc_glass{sx}", (x, -0.12, R.SCONCE_Z - 0.01), (0.13, 0.13, 0.19), lantern_glass)
    for cx in (-1, 1):
        for cy in (-1, 1):
            box(f"sc_post{sx}{cx}{cy}", (x + cx * 0.07, -0.12 + cy * 0.07, R.SCONCE_Z - 0.01), (0.014, 0.014, 0.2), S["black"])
    box(f"sc_base{sx}", (x, -0.12, R.SCONCE_Z - 0.115), (0.15, 0.15, 0.02), S["black"])
    ld = bpy.data.lights.new(f"sconce{sx}", "POINT")
    ld.energy, ld.color, ld.shadow_soft_size = 28.0, (1.0, 0.70, 0.42), 0.05
    lo = link(bpy.data.objects.new(f"sconce{sx}", ld))
    lo.location = (x, -0.12, R.SCONCE_Z - 0.01)
    SCONCES.append(lo)
# a street lamp far behind the camera: a soft warm wash on the house front
ld = bpy.data.lights.new("street", "SPOT")
ld.energy, ld.color, ld.spot_size, ld.spot_blend, ld.shadow_soft_size = 9000.0, (1.0, 0.80, 0.58), math.radians(70), 0.9, 0.4
st = link(bpy.data.objects.new("street", ld))
st.location = (4.5, -15.0, 6.5)
d_ = V((0.0, 0.0, 1.0)) - V(st.location)
st.rotation_euler = d_.to_track_quat("-Z", "Y").to_euler()

# ---------------------------------------------------------------- the garage inside
IN_T = 0.1
box("in_back", ((x0 + x1) / 2, D + IN_T / 2, H / 2), (x1 - x0 + 2 * IN_T, IN_T, H), S["inwall"])
box("in_left", (x0 - IN_T / 2, D / 2, H / 2), (IN_T, D, H), S["inwall"])
box("in_right", (x1 + IN_T / 2, D / 2, H / 2), (IN_T, D, H), S["inwall"])
box("in_ceil", ((x0 + x1) / 2, D / 2, H + IN_T / 2), (x1 - x0 + 2 * IN_T, D, IN_T), S["inwall"])
box("in_front", ((x0 + x1) / 2, WT + 0.01, (H + WALL_TOP) / 2), (x1 - x0, 0.02, 0.3), S["inwall"])   # above the header inside
# the door's tracks: a steel angle along each side, up, round and back under the ceiling
for sx in (-1, 1):
    bm = bmesh.new()
    xx = sx * (R.DOOR_W / 2 + 0.035)
    rows = []
    s = 0.0
    while s < R.OPEN_MAX + R.PANEL_N * R.PANEL_H + 0.05:
        (yy, zz), (dy, dz) = R.track(s)
        n = (0.0, -dz, dy)
        p = V((xx, yy + 0.02 * dz, zz - 0.02 * dy))
        rows.append([bm.verts.new(p + V((sx * a, n[1] * b, n[2] * b))) for a, b in ((-0.02, 0.0), (0.02, 0.0), (0.02, 0.05), (-0.02, 0.05))])
        s += 0.05
    for ra, rb in zip(rows, rows[1:]):
        for k in range(4):
            bm.faces.new((ra[k], ra[(k + 1) % 4], rb[(k + 1) % 4], rb[k]))
    make(f"track{sx}", bm, S["rail"])
# the opener on the ceiling, its rail to the door and its light
box("opener", (0.0, 3.45, H - 0.22), (0.36, 0.55, 0.20), mat("opener", (0.75, 0.75, 0.72), rough=0.5), bev=0.01)
opener_lens = mat("opener_lens", (1, 1, 1), rough=0.4, emit=(1.0, 0.86, 0.66), estr=0.0)
box("opener_lens", (0.0, 3.45, H - 0.325), (0.22, 0.16, 0.012), opener_lens)
box("opener_rail", (0.0, 1.85, H - 0.14), (0.05, 3.2, 0.04), S["rail"])
box("opener_hang", (0.0, 3.45, H - 0.07), (0.03, 0.03, 0.14), S["rail"])
# LED battens on the ceiling
batten = mat("batten", (1, 1, 1), rough=0.3, emit=(1.0, 0.94, 0.84), estr=0.0)
INSIDE_LIGHTS = []
for k, yb in enumerate((1.6, 4.4)):
    for xb in (-1.2, 1.2):
        box(f"batten{k}{xb}", (xb, yb, H - 0.02), (0.08, 1.2, 0.03), batten)
    al = bpy.data.lights.new(f"inside{k}", "AREA")
    al.shape, al.size, al.size_y, al.color = "RECTANGLE", 3.0, 1.4, (1.0, 0.92, 0.80)
    al.energy = 0.0
    ao = link(bpy.data.objects.new(f"inside{k}", al))
    ao.location = (0.0, yb, H - 0.06)
    ao.visible_camera = False
    INSIDE_LIGHTS.append(ao)
INSIDE_EMIT = [batten, opener_lens]
# shelving on the back left with storage bins
for xs in (-2.75, -1.05):
    for ys in (D - 0.5, D - 0.08):
        box(f"post{xs}{ys}", (xs, ys, 0.95), (0.035, 0.035, 1.9), S["steel"])
for zs in (0.12, 0.62, 1.12, 1.62):
    box(f"shelf{zs}", (-1.9, D - 0.29, zs), (1.75, 0.46, 0.025), S["wood"])
    xs = -2.65
    while xs < -1.25:
        w = rnd.uniform(0.28, 0.48)
        if xs + w > -1.12:
            break
        h = rnd.uniform(0.22, 0.40)
        box(f"bin{zs}{xs}", (xs + w / 2, D - 0.30, zs + 0.0125 + h / 2), (w - 0.02, rnd.uniform(0.32, 0.42), h), rnd.choice(BOXM), bev=0.01)
        xs += w + rnd.uniform(0.01, 0.06)
# the workbench on the back right, a pegboard and tools
box("bench_top", (1.75, D - 0.35, 0.90), (1.9, 0.65, 0.05), S["wood"], bev=0.005)
for bx_ in (0.88, 2.62):
    for by_ in (D - 0.62, D - 0.08):
        box(f"bleg{bx_}{by_}", (bx_, by_, 0.44), (0.06, 0.06, 0.88), S["wood"])
box("bench_shelf", (1.75, D - 0.35, 0.18), (1.8, 0.6, 0.025), S["wood"])
box("peg", (1.75, D - 0.015, 1.45), (1.9, 0.02, 0.9), S["peg"])
for k in range(9):
    tx = 1.0 + k * 0.19 + rnd.uniform(-0.03, 0.03)
    th = rnd.uniform(0.18, 0.34)
    box(f"tool{k}", (tx, D - 0.04, 1.55 - th / 2 + rnd.uniform(-0.1, 0.15)), (rnd.uniform(0.025, 0.06), 0.025, th), rnd.choice([S["black"], S["steel"], BOXM[3]]))
box("toolbox", (1.3, D - 0.35, 1.02), (0.45, 0.22, 0.19), BOXM[3], bev=0.01)
box("vice", (2.35, D - 0.45, 0.98), (0.14, 0.2, 0.12), S["steel"], bev=0.01)
# a bicycle-free floor: two bins, a ladder on the right wall
box("floorbin1", (-2.45, 3.2, 0.25), (0.5, 0.4, 0.5), BOXM[4], bev=0.02)
box("floorbin2", (-2.45, 3.75, 0.2), (0.45, 0.4, 0.4), BOXM[2], bev=0.02)
for sy in (-1, 1):
    lr = box(f"ladder{sy}", (x1 - 0.08, 2.6 + sy * 0.2, 1.0), (0.04, 0.06, 2.0), S["rail"])
for k in range(6):
    box(f"rung{k}", (x1 - 0.08, 2.6, 0.25 + k * 0.3), (0.03, 0.4, 0.03), S["rail"])

# ---------------------------------------------------------------- the door: four panels, a bottom seal; placed by state()
DOOR_PANELS = []
for i in range(R.PANEL_N):
    root = empty(f"panel_root{i}")
    root.rotation_mode = "QUATERNION"
    box(f"panel{i}", (0, 0, 0), (R.DOOR_W, R.PANEL_H - 0.003, R.PANEL_T), [S["door"]], root, bev=0.006, seg=2)
    box(f"panel_in{i}", (0, 0, -R.PANEL_T / 2 - 0.0015), (R.DOOR_W - 0.02, R.PANEL_H - 0.02, 0.002), S["door_in"], root)
    if i == 0:
        box("seal", (0, -R.PANEL_H / 2 - 0.004, 0), (R.DOOR_W - 0.02, 0.012, R.PANEL_T * 0.8), S["seal"], root)
    DOOR_PANELS.append(root)
# a panel root's axes: x along the door, y its up (along the track), z its outward normal; the inner skin is at -z


def place_door(k):
    for root, (c, up, n) in zip(DOOR_PANELS, R.door_panels(k)):
        root.matrix_world = Matrix((
            (1.0, 0.0, 0.0, c[0]), (0.0, up[1], n[1], c[1]), (0.0, up[2], n[2], c[2]), (0, 0, 0, 1)))


place_door(0.0)
DOOR_C = (0.0, 0.0, 1.1)
