"""
Pure-Python geometry for the Tesla film (no bpy): the car's lofted body, the phone and where it is held, the board's
plug-in path, and the two hands as metaball elements posed by IK. scene_tesla.py builds Blender objects from it;
.vidwork/blender-tesla/preview.py draws it with PIL so layout is checked here before a GPU is rented.

Frames:
  world   metres, z up, ground z = 0. The car points +x, centred on the origin; its left side is +y, its rear -x.
  phone   X across the screen (right), Y up the screen, Z out of the screen. Origin: the phone's centre.
  hand    X wrist -> fingers, Z the back of the hand, Y toward the thumb (right hand; the left hand mirrors Y).
"""
import math

# ---------------------------------------------------------------- vectors (tuples)
def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, s): return (a[0] * s, a[1] * s, a[2] * s)
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def length(a): return math.sqrt(dot(a, a))
def norm(a):
    l = length(a)
    return (a[0] / l, a[1] / l, a[2] / l)
def lerp(a, b, k): return add(a, mul(sub(b, a), k))
def clamp(x, a, b): return max(a, min(b, x))
def smooth(x):
    x = clamp(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)
def ease(x): return 0.5 - 0.5 * math.cos(math.pi * clamp(x, 0, 1))
def ease_out(x): return 1 - (1 - clamp(x, 0, 1)) ** 3
def lin(t, a, b): return clamp((t - a) / (b - a), 0.0, 1.0)


def rot_axis(v, axis, ang):
    """Rodrigues: v rotated by ang about unit axis"""
    c, s = math.cos(ang), math.sin(ang)
    return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)))


class Frame:
    """an orthonormal frame: origin o and axes x, y, z (world vectors); to_world maps local points"""
    def __init__(self, o, x, y, z):
        self.o, self.x, self.y, self.z = o, x, y, z

    @staticmethod
    def from_xz(o, x, z_hint):
        x = norm(x)
        y = norm(cross(z_hint, x))
        z = cross(x, y)
        return Frame(o, x, y, z)

    def p(self, v):      # local point -> parent
        return add(self.o, add(add(mul(self.x, v[0]), mul(self.y, v[1])), mul(self.z, v[2])))

    def d(self, v):      # local direction -> parent
        return add(add(mul(self.x, v[0]), mul(self.y, v[1])), mul(self.z, v[2]))

    def inv_p(self, w):
        r = sub(w, self.o)
        return (dot(r, self.x), dot(r, self.y), dot(r, self.z))

    def inv_d(self, w):
        return (dot(w, self.x), dot(w, self.y), dot(w, self.z))

    def compose(self, f):
        """f is a frame in my local coordinates -> the same frame in my parent's"""
        return Frame(self.p(f.o), self.d(f.x), self.d(f.y), self.d(f.z))


# ================================================================ the car
WB_X = 1.44              # wheel centres at x = +-WB_X
WHEEL_R, WHEEL_W, WHEEL_Y = 0.335, 0.235, 0.80
ARCH_R = 0.405
CAR_L = 4.72


def _mono(pts, x):
    """monotone cubic (Fritsch-Carlson) through pts sorted by x"""
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    n = len(pts)
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
    i = max(k for k in range(n - 1) if xs[k] <= x)
    h = xs[i + 1] - xs[i]
    t = (x - xs[i]) / h
    h00, h10, h01, h11 = 2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]


ROOF = [(-2.375, 0.86), (-2.355, 0.99), (-2.30, 1.045), (-2.15, 1.065), (-1.92, 1.085), (-1.40, 1.215), (-0.75, 1.395),
        (-0.30, 1.440), (0.20, 1.430), (0.55, 1.33), (1.05, 0.955), (1.60, 0.885), (2.10, 0.80), (2.32, 0.70), (2.375, 0.56)]
BELT = [(-2.4, 1.0), (-1.9, 1.0), (0.0, 0.975), (1.1, 0.94), (2.4, 0.86)]


def z_top(x): return _mono(ROOF, x)
def z_belt(x): return _mono(BELT, x)


def z_bot(x):
    z = 0.16 + 0.05 * smooth((abs(x) - 1.9) / 0.45)
    for xw in (-WB_X, WB_X):
        dx = x - xw
        if abs(dx) < ARCH_R:
            z = max(z, WHEEL_R + math.sqrt(ARCH_R ** 2 - dx * dx) * 0.98)
    return z


def half_w(x):
    a = abs(x)
    w = 0.928 - (0.135 * ((a - 1.55) / 0.82) ** 2 if a > 1.55 else 0.0)
    if x < -2.0:                     # the tail rounds off in plan, so the back is not a flat wall
        w -= 0.10 * smooth((-x - 2.0) / 0.36) ** 1.5
    return w


def section(x):
    """half section (y >= 0), bottom centre to top centre, 11 points; and per-segment zone tags"""
    zt, zb, w = z_top(x), z_bot(x), half_w(x)
    g = smooth((zt - 1.0) / 0.32)                      # greenhouse presence: 0 over hood and trunk, 1 in the cabin
    zbe = min(z_belt(x), zt - 0.055)
    zs = min(0.80, zbe - 0.09)
    zb = min(zb, zs - 0.04)
    wg_top = (w - 0.10) * (1 - g) + 0.60 * g
    wg_belt = (w - 0.03) * (1 - g) + 0.835 * g
    pts = [
        (0.0, zb + 0.01), (w - 0.13, zb), (w - 0.025, zb + 0.035),
        (w - 0.004, zb + 0.45 * (zs - zb)), (w, zs), (w - 0.022, zbe),
        (wg_belt, zbe + 0.022 * g + 0.004), (wg_top + 0.06 * g + 0.035 * (1 - g), zt - 0.06 * g - 0.02 * (1 - g)),
        (wg_top, zt - 0.012), (wg_top * 0.5, zt - 0.002 * g), (0.0, zt),
    ]
    return pts, g


def stations():
    xs = []
    x = -2.30
    while x < 2.30:
        xs.append(round(x, 4))
        near = min(abs(x + WB_X), abs(x - WB_X))
        x += 0.055 if near < ARCH_R + 0.08 else (0.07 if abs(x) > 1.8 else 0.13)
    xs.append(2.30)
    return xs


def car_loft():
    """rings: list of (x, [(y, z)... full ring], tags) plus end-cap rings shrunk for rounding"""
    rings = []
    def full(pts):
        half = pts
        other = [(-y, z) for (y, z) in reversed(pts[1:-1])]
        return half + other
    xs = stations()
    for x in xs:
        p, g = section(x)
        rings.append((x, full(p), g))
    # rounded ends: shrink the end section toward its centre over two extra rings
    for end, sgn in ((xs[0], -1), (xs[-1], 1)):
        p, g = section(end)
        zc = sum(z for _, z in p) / len(p)
        for dx, s in ((0.025, 0.975), (0.048, 0.92), (0.066, 0.82), (0.078, 0.66)):
            q = [(y * s, zc + (z - zc) * (s + (1 - s) * 0.4)) for (y, z) in p]
            ring = (round(end + sgn * dx, 4), full(q), g)
            if sgn < 0:
                rings.insert(0, ring)
            else:
                rings.append(ring)
    return rings


# the charge port: rear-left quarter above the wheel, behind the arch, under the light bar
PORT_X, PORT_Z = -1.985, 0.855
PORT_W, PORT_H = 0.112, 0.084
LIGHT_Z = 1.005


# ================================================================ the phone and where it is held
PH_W, PH_H, PH_T, PH_R = 0.0715, 0.1470, 0.0080, 0.0105     # slab phone; corner radius
SCR_W, SCR_H, SCR_R = 0.0670, 0.1425, 0.0088                 # the glass's lit area
SCREEN_CSS = (390, 830)                                     # screen-tesla.html; the same aspect as SCR_W:SCR_H
PORT_W_PH, PORT_H_PH, PORT_DEPTH = 0.0089, 0.0033, 0.0068    # the phone's USB-C receptacle

# the person stands behind-left of the car looking at the charge port; eye and phone in world space
EYE = (-2.98, 1.93, 1.60)
PHONE_AT = (-2.77, 1.66, 1.27)
PHONE_TILT = math.radians(28)      # top of the phone tipped away from the eye, from vertical
PHONE_YAW = math.radians(6)        # a little turn so the hand side reads


def phone_frame(port=(PORT_X, 0.91, PORT_Z)):
    f = norm((port[0] - EYE[0], port[1] - EYE[1], 0.0))      # facing the port, level
    f = rot_axis(f, (0, 0, 1), PHONE_YAW)
    r = cross(f, (0, 0, 1))                                    # the person's right
    yp = add(mul((0, 0, 1), math.cos(PHONE_TILT)), mul(f, math.sin(PHONE_TILT)))
    zp = cross(r, yp)
    return Frame(PHONE_AT, r, yp, zp)


# ---------------------------------------------------------------- board in the phone frame
# board frame (tex_tesla.py): USB edge at Y=0, top face Z=0, parts on the top face.
# Pose "D" (Luis, 2026-11-08, .vidwork/plug-diagram-D.png and the ISM Waver photos IMG_0057-0060): a VERTICAL USB-C
# plug stands on the board's top face near the USB end (its axis the board's normal +Z, its wide side across the
# board's width X). Plugged in, the board lies flat under the phone's bottom edge (its plane perpendicular to the
# phone's long axis), top face (parts, plug) up toward the phone, its LONG axis along the screen's normal: the USB end
# just past the phone's back, the prongs/antenna end standing out ~45 mm in front of the screen, like a little flag.
BOARD_TH = 0.001
PLUG_X, PLUG_Y = 0.0, -0.0050       # the plug's axis on the top face (board frame): the USB edge 1 mm past the back
PLUG_W, PLUG_T = 0.00825, 0.0024    # the tongue that goes into the port (wide x thick)
PLUG_COLLAR = 0.0016                # the plug's shell between the board's top face and the phone when seated
PLUG_IN = 0.0066                    # the tongue's length into the port
GAP = 0.0002                        # the collar's top to the phone's bottom face when seated
BOARD_X = (1.0, 0.0, 0.0)           # seated board axes in the phone frame
BOARD_Y = (0.0, 0.0, -1.0)
BOARD_Z = (0.0, 1.0, 0.0)


def board_frame(t, T):
    """the board's frame in the phone frame at time t (seconds) per tesla.json T: it comes up from below, plug first
    along the phone's long axis, and seats"""
    k = ease_out(lin(t, T["plugStart"], T["plugSeated"]))
    k2 = ease(lin(t, T["plugStart"] - 1.0, T["plugStart"]))   # comes up into place before the push
    far = 1 - k
    # the plug's foot (top face, plug axis) in the phone frame
    foot = (-0.008 * (1 - k2), -PH_H / 2 - GAP - PLUG_COLLAR - 0.040 * far - 0.035 * (1 - k2), 0.004 * (1 - k2))
    # a slight tilt when far: the prong end dips (about the phone's X) and the board yaws a little (about Y)
    a = math.radians(-6) * far * far - math.radians(14) * (1 - k2)
    b = math.radians(5) * far * far + math.radians(10) * (1 - k2)
    def rot(v):
        return rot_axis(rot_axis(v, (1.0, 0.0, 0.0), a), (0.0, 1.0, 0.0), b)
    x, y, z = rot(BOARD_X), rot(BOARD_Y), rot(BOARD_Z)
    o = sub(foot, add(mul(x, PLUG_X), mul(y, PLUG_Y)))
    return Frame(o, x, y, z)

# ================================================================ hands (metaballs)
# visible radii (m); the scene converts them to metaball radii for each element's stiffness
FINGERS = {   #   MCP knuckle (hand frame)    bone lengths               radii (prox, mid, dist)    spread
    "index":  ((0.092, 0.025, 0.003), (0.045, 0.026, 0.021), (0.0092, 0.0081, 0.0073), math.radians(7)),
    "middle": ((0.097, 0.007, 0.004), (0.049, 0.030, 0.022), (0.0094, 0.0083, 0.0075), math.radians(1)),
    "ring":   ((0.092, -0.011, 0.003), (0.046, 0.029, 0.022), (0.0089, 0.0078, 0.0071), math.radians(-5)),
    "pinky":  ((0.082, -0.027, 0.001), (0.036, 0.021, 0.020), (0.0078, 0.0068, 0.0063), math.radians(-12)),
}
THUMB_CMC = (0.018, 0.024, -0.010)
THUMB_META = (0.50, 0.70, -0.50)        # rest direction of the metacarpal (hand frame)
THUMB_POLE = (0.0, 0.45, 0.9)           # the thumb's knuckle bulges this way (hand frame) unless a pose says
THUMB_LEN = (0.044, 0.032, 0.027)        # metacarpal, proximal, distal
THUMB_RAD = (0.0125, 0.0106, 0.0098)


def finger_chain(K, lens, spread, th1, th2, th3):
    """joint positions in the hand frame for flexions (rad); the last is the fingertip centre"""
    u = (math.cos(spread), math.sin(spread), 0.0)
    v = (0.0, 0.0, -1.0)
    out = [K]
    phi = 0.0
    p = K
    for L, th in zip(lens, (th1, th2, th3)):
        phi += th
        d = add(mul(u, math.cos(phi)), mul(v, math.sin(phi)))
        p = add(p, mul(d, L))
        out.append(p)
    return out, u, v


def finger_ik(name, target):
    """flexions putting the fingertip on target (hand frame), DIP = 0.7 PIP; returns joints and the miss (m)"""
    K, lens, rads, spread0 = FINGERS[name]
    lens = (lens[0], lens[1], lens[2] - rads[2] * 0.9)
    w = sub(target, K)
    # the finger yaws toward the target (within what a knuckle allows), then bends in that plane
    spread = clamp(math.atan2(w[1], max(w[0], 0.01)), spread0 - 0.30, spread0 + 0.30)
    u = (math.cos(spread), math.sin(spread), 0.0)
    a, b = dot(w, u), -w[2]
    best = None
    for i in range(0, 61):
        t1 = -0.35 + i * (1.95 / 60)
        for j in range(0, 46):
            t2 = j * (1.9 / 45)
            p1 = (lens[0] * math.cos(t1), lens[0] * math.sin(t1))
            p2 = (p1[0] + lens[1] * math.cos(t1 + t2), p1[1] + lens[1] * math.sin(t1 + t2))
            p3 = (p2[0] + lens[2] * math.cos(t1 + 1.7 * t2), p2[1] + lens[2] * math.sin(t1 + 1.7 * t2))
            e = (p3[0] - a) ** 2 + (p3[1] - b) ** 2
            if best is None or e < best[0]:
                best = (e, t1, t2)
    _, t1, t2 = best
    for step in (0.02, 0.006, 0.002):                     # refine
        for _ in range(12):
            for d1, d2 in ((step, 0), (-step, 0), (0, step), (0, -step)):
                q1, q2 = t1 + d1, t2 + d2
                p1 = (lens[0] * math.cos(q1), lens[0] * math.sin(q1))
                p2 = (p1[0] + lens[1] * math.cos(q1 + q2), p1[1] + lens[1] * math.sin(q1 + q2))
                p3 = (p2[0] + lens[2] * math.cos(q1 + 1.7 * q2), p2[1] + lens[2] * math.sin(q1 + 1.7 * q2))
                e = (p3[0] - a) ** 2 + (p3[1] - b) ** 2
                if e < best[0]:
                    best, t1, t2 = (e, q1, q2), q1, q2
    joints, _, _ = finger_chain(K, lens, spread, t1, t2, 0.7 * t2)
    miss = length(sub(joints[-1], target))
    return joints, miss, spread


def two_bone(M, T, l1, l2, pole):
    """IK: joint J between M and T with bones l1, l2, bent toward pole (a direction)"""
    d = sub(T, M)
    D = clamp(length(d), abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999)
    dh = norm(d)
    ca = clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1)
    sa = math.sqrt(1 - ca * ca)
    ph = sub(pole, mul(dh, dot(pole, dh)))
    ph = norm(ph) if length(ph) > 1e-6 else norm(cross(dh, (0, 0, 1)))
    J = add(M, add(mul(dh, l1 * ca), mul(ph, l1 * sa)))
    tip = add(J, mul(norm(sub(add(M, mul(dh, D)), J)), l2))
    return J, tip


PALM = [   # ellipsoids in the hand frame: centre, semi-axes (visible), yaw about Z (rad)
    ((0.052, -0.001, 0.000), (0.046, 0.040, 0.0125), 0.0),
    ((0.034, 0.026, -0.006), (0.032, 0.017, 0.0135), math.radians(28)),    # thenar
    ((0.044, -0.027, -0.004), (0.036, 0.013, 0.0115), math.radians(-6)),   # hypothenar
    ((0.004, 0.000, -0.001), (0.026, 0.029, 0.0175), 0.0),                 # wrist
]


def hand_elements(hand, pose, side="R"):
    """metaball families for one hand, all in the parent frame of `hand` (a Frame).
    pose: {"tips": {finger: target in hand frame | None}, "curl": {finger: (t1, t2)}, "thumb": {"tip": hand-frame point,
    "pole": hand-frame dir, "meta": hand-frame dir}}.
    Returns {family: [element...]}, nails [...], report {name: miss}. element: dict(kind, co, r, s, axis, half, size)."""
    my = -1.0 if side == "L" else 1.0
    def P(v):                        # hand-frame point (right-hand coordinates) -> parent
        return hand.p((v[0], v[1] * my, v[2]))
    def D(v):
        return hand.d((v[0], v[1] * my, v[2]))
    fam = {"palm": []}
    nails = []
    rep = {}
    for c, semi, yaw in PALM:
        fam["palm"].append({"kind": "ELLIPSOID", "co": P(c), "r": 1.0, "semi": semi, "x": D((math.cos(yaw), math.sin(yaw), 0)),
                            "z": D((0, 0, 1)), "s": 3.0})
    for name, (K, lens, rads, spread) in FINGERS.items():
        tgt = pose.get("tips", {}).get(name)
        if tgt is not None:
            tl = hand.inv_p(tgt)
            tl = (tl[0], tl[1] * my, tl[2])
            joints, miss, spread = finger_ik(name, tl)
            rep[name] = round(miss * 1000, 1)
        else:
            t1, t2 = pose["curl"][name]
            joints, _, _ = finger_chain(K, (lens[0], lens[1], lens[2] - rads[2] * 0.9), spread, t1, t2, 0.7 * t2)
        els = []
        for k in range(3):
            a, b = joints[k], joints[k + 1]
            els.append(capsule(P(a), P(b), rads[k], 5.0))
        # the palm keeps the first part of the proximal phalanx (the web between the fingers)
        fam["palm"].append(capsule(P(joints[0]), P(lerp(joints[0], joints[1], 0.32)), rads[0] * 1.02, 5.0))
        fam[name] = els
        # nail: on the dorsal side of the distal phalanx, toward its tip
        a, b = joints[2], joints[3]
        bone = norm(sub(b, a))
        u = (math.cos(spread), math.sin(spread), 0.0)
        lat = cross((0, 0, 1), u)
        dors = norm(cross(bone, lat))
        if dot(dors, (0, 0, 1)) < 0:
            dors = mul(dors, -1)
        nails.append(nail(P(lerp(a, b, 0.62)), D(bone), D(dors), rads[2], my))
    # thumb
    th = pose["thumb"]
    def to_h(v, point=True):
        l = hand.inv_p(v) if point else hand.inv_d(v)
        return (l[0], l[1] * my, l[2])
    cmc = THUMB_CMC
    tgt = to_h(th["tip"])
    pole = norm(to_h(th["pole"], False)) if th.get("pole") else norm(THUMB_POLE)
    # the metacarpal leans toward the target from its rest direction, so the two bones after it can reach
    meta_d = norm(lerp(norm(THUMB_META), norm(sub(tgt, cmc)), th.get("lean", 0.45)))
    mcp = add(cmc, mul(meta_d, THUMB_LEN[0]))
    l2 = THUMB_LEN[2] - THUMB_RAD[2] * 0.9
    J, tip = two_bone(mcp, tgt, THUMB_LEN[1], l2, pole)
    rep["thumb"] = round(length(sub(tip, tgt)) * 1000, 1)
    th = {"pole": pole}
    if pose.get("forearm"):           # the forearm toward the body (into the sleeve)
        fd = norm(to_h(pose["forearm"], False))
        fam["palm"].append(capsule(P((-0.004, 0, 0)), P(mul(fd, 0.13)), 0.0215, 3.0))
    fam["thumb"] = [capsule(P(cmc), P(mcp), THUMB_RAD[0], 4.0), capsule(P(mcp), P(J), THUMB_RAD[1], 5.0),
                    capsule(P(J), P(tip), THUMB_RAD[2], 5.0)]
    fam["palm"].append(capsule(P(cmc), P(lerp(cmc, mcp, 0.75)), THUMB_RAD[0] * 1.05, 4.0))
    bone = norm(sub(tip, J))
    dors = norm(sub(th["pole"], mul(bone, dot(th["pole"], bone))))
    nails.append(nail(P(lerp(J, tip, 0.60)), D(bone), D(dors), THUMB_RAD[2], my, big=True))
    joints_out = {"thumb_tip": P(tip), "thumb_ip": P(J), "thumb_mcp": P(mcp)}
    return fam, nails, rep, joints_out


def capsule(a, b, r, s):
    return {"kind": "CAPSULE", "a": a, "b": b, "co": lerp(a, b, 0.5), "half": length(sub(b, a)) / 2,
            "axis": norm(sub(b, a)) if length(sub(b, a)) > 1e-9 else (1, 0, 0), "r": r, "s": s}


def nail(c, bone, dors, r, my, big=False):
    # sits on the surface: centre just under the skin so a thin shell shows
    return {"co": add(c, mul(dors, r * 0.80)), "bone": bone, "dors": dors,
            "size": ((0.0062 if big else 0.0052), r * (0.80 if big else 0.82), 0.0011)}


# ---------------------------------------------------------------- the two hands' poses over time
def right_hand_frame(pf):
    """the right hand holding the phone from behind and the right edge, in the phone frame (then pf -> world)"""
    # fingers run up-left across the back of the phone; the back of the hand faces right and away
    W = RH_WRIST
    X = norm(sub(RH_KNUCKLE, W))
    Y = norm(cross(RH_BACK, X))
    Zh = cross(X, Y)
    return Frame(W, X, Y, Zh)


RH_WRIST = (0.068, -0.064, -0.028)      # phone frame
RH_KNUCKLE = (-0.002, -0.008, -0.0165)  # where the middle knuckle points from the wrist
RH_BACK = (0.05, 0.10, -1.0)             # the back of the hand faces away; the palm holds the phone's back


def right_hand_pose(t, T, button):
    """button: the tap point on the glass in the phone frame"""
    # fingertips curl round the left edge of the phone, spaced down it; the pinky under the bottom-left
    edge_x = -PH_W / 2 - 0.0062
    tips = {
        "index": (edge_x + 0.0012, 0.030, -0.0012),
        "middle": (edge_x, 0.010, -0.0008),
        "ring": (edge_x + 0.0010, -0.010, -0.0012),
        "pinky": (edge_x + 0.0045, -0.030, -0.0040),
    }
    rest = (0.0215, -0.052, 0.0175)                   # hovering over the lower right of the glass
    above = (button[0] + 0.004, button[1] - 0.004, 0.0165)
    press = (button[0], button[1], SCR_THUMB_Z)
    if t < T["thumbMove"][0]:
        tip = rest
    elif t < T["thumbMove"][1]:
        tip = lerp(rest, above, ease(lin(t, *T["thumbMove"])))
    elif t < T["tap"]:
        tip = lerp(above, press, ease(lin(t, T["tap"] - 0.16, T["tap"])))
    else:
        k = ease(lin(t, T["tap"] + 0.08, T["tap"] + 0.40))
        tip = lerp(press, lerp(above, rest, 0.35), k)
    # a breath of motion so the hand is never frozen
    sway = 0.0007 * math.sin(t * 1.3)
    tip = (tip[0] + sway, tip[1], tip[2])
    return {"tips": tips, "thumb": {"tip": tip, "pole": (0.25, -0.1, 1.0)}, "forearm": RH_FOREARM}


SCR_THUMB_Z = PH_T / 2 + THUMB_RAD[2] * 0.93      # the thumb pad just touches the glass


def left_hand_frame(t, T, bf):
    """the left hand brings the board up from below (pinching its far end), lets go, and drops away"""
    # anchored to the board until it lets go
    away = ease(lin(t, T["leftOut"][0], T["leftOut"][1]))
    if t > T["leftOut"][0]:          # once it lets go the hand no longer follows the board
        bf = board_frame(T["leftOut"][0], T)
    X = norm(LH_X)
    Y = norm(cross(LH_BACK, X))
    Zh = cross(X, Y)
    pinch = bf.p(PINCH)
    W = add(pinch, LH_OFF)
    # pose D: first slide off the prong end (+Z, toward the viewer), then drop away
    off_end = ease(lin(t, T["leftOut"][0], T["leftOut"][0] + 0.35))
    W = add(W, (-0.035 * away, -0.11 * away, 0.022 * off_end + 0.02 * away))
    return Frame(W, X, Y, Zh), pinch


PINCH = (-0.0085, -0.0455, -0.0005)     # board frame: the far end of the IR prong (thumb and index on its two faces)
LH_X = (0.432, 0.57, 0.699)            # left hand: wrist -> fingers (phone frame); found by .vidwork search_lh2.py
LH_BACK = (-0.042, -0.916, 0.399)      # the back of the left hand
LH_OFF = (-0.0665, -0.0872, -0.0317)      # wrist from the pinch point (phone frame)


def left_hand_pose(t, T, bf, hf):
    let_go = ease(lin(t, T["leftOut"][0] - 0.3, T["leftOut"][0]))
    t0 = min(t, T["leftOut"][0])
    bf0 = board_frame(t0, T)
    hf0, _ = left_hand_frame(t0, T, bf0)
    # the board pinched by its faces near the far end of the IR prong: the thumb pad on one face, the index pad on the
    # other (LH_THUMB_TOP: the thumb on the parts face); they open to let go
    s = 1.0 if LH_THUMB_TOP else -1.0
    top = bf0.p((PINCH[0], PINCH[1] + 0.0012, PINCH[2] + s * (BOARD_TH / 2 + THUMB_RAD[2] * 0.92 + 0.003 * let_go)))
    under = bf0.p((PINCH[0], PINCH[1] + 0.0020, PINCH[2] - s * (BOARD_TH / 2 + FINGERS["index"][2][2] * 0.92 + 0.003 * let_go)))
    # after letting go the fingers keep their place in the hand while it drops away
    top = hf.p(hf0.inv_p(top))
    under = hf.p(hf0.inv_p(under))
    return {"tips": {"index": under},
            "curl": dict(LH_CURL),
            "thumb": {"tip": top, "lean": LH_LEAN}, "forearm": LH_FOREARM}


LH_THUMB_TOP = False                    # pose D: the thumb under the board, the index on the parts face
LH_CURL = {"middle": (1.05, 1.15), "ring": (1.15, 1.25), "pinky": (1.25, 1.25)}
LH_LEAN = 0.34


# ---------------------------------------------------------------- forearms (phone frame): from each wrist toward the body
RH_FOREARM = (0.30, -0.70, 0.62)
LH_FOREARM = (-0.35, -0.72, 0.55)


# ================================================================ camera plan
CAM_ELEV = (math.radians(30), math.radians(26))     # the plug shot, the tap shot: above the screen normal (pose D)
CAM_YAW = (math.radians(-16), math.radians(-14))     # and a little to the phone's left
def shots(aspect, pf, port, T, fps=30):
    """camera keys [(t, cam, aim, fstop, lens)] in world space; a cut is two keys one frame apart.
    pf: the phone Frame in world; port: the charge port's centre on the body (world); and its outward normal."""
    port, pn = port
    P = pf.p                                    # phone frame -> world
    dt = 1.0 / fps
    tall = aspect == "9x16"
    def ph(cam, aim):                           # a phone-frame shot
        return P(cam), P(aim)
    # S1: the car's rear-left quarter at dusk (nobody there yet)
    if tall:
        s1a = ((-5.05, 2.35, 0.72), (-2.05, 0.45, 0.85), 8.0, 27.0)
        s1b = ((-4.80, 2.15, 0.76), (-2.05, 0.45, 0.85), 8.0, 27.0)
    else:
        s1a = ((-4.55, 2.55, 0.62), (-1.55, 0.55, 0.80), 8.0, 32.0)
        s1b = ((-4.30, 2.33, 0.66), (-1.55, 0.55, 0.80), 8.0, 32.0)
    # S2: phone and board; S3: the tap, close on the lower phone and the board.
    # Pose D: the board stands out of the screen side under the phone, parts face up, so the close-ups sit CAM_ELEV above
    # the screen normal (looking down onto the board's top face and its prongs pointing at the camera) and CAM_YAW to
    # the phone's left, so the board is seen three-quarter rather than end-on
    def phone_cam(aim, dist, side=0.0, elev=CAM_ELEV[0], yaw=CAM_YAW[0]):
        ce = math.cos(elev)
        return (aim[0] + side + dist * ce * math.sin(yaw), aim[1] + dist * math.sin(elev), aim[2] + dist * ce * math.cos(yaw))
    if tall:
        a2 = (0.0, -0.046, 0.0); c2a = phone_cam(a2, 0.36, 0.012); c2b = phone_cam(a2, 0.34, 0.006)
        a3 = (0.0, -0.058, 0.0); c3 = phone_cam(a3, 0.29, 0.004, CAM_ELEV[1], CAM_YAW[1])
        L2 = 50.0
    else:
        a2 = (0.002, -0.046, 0.0); c2a = phone_cam(a2, 0.50, 0.016); c2b = phone_cam(a2, 0.47, 0.008)
        a3 = (0.0, -0.074, 0.0); c3 = phone_cam(a3, 0.38, 0.004, CAM_ELEV[1], CAM_YAW[1])
        L2 = 50.0
    s2a = ph(c2a, a2) + (5.6, L2)
    s2b = ph(c2b, a2) + (5.6, L2)
    s3 = ph(c3, a3) + (5.6, L2)
    s3b = ph(add(c3, (0.0, 0.0, -0.012)), a3) + (5.6, L2)
    # S4: the charge port, close, from behind-left; the door opens toward the camera's right
    back = norm((-1.0, 0.0, 0.0))
    s4c = add(port, add(mul(pn, 0.66), add(mul(back, 0.44), (0, 0, 0.16))))
    s4c2 = add(port, add(mul(pn, 0.58), add(mul(back, 0.39), (0, 0, 0.14))))
    s4 = (s4c, port, 4.0, 50.0 if not tall else 45.0)
    s4b = (s4c2, port, 4.0, 50.0 if not tall else 45.0)
    # S5: over the shoulder, the phone low right, the open port glowing beyond it; slow pull back
    # the camera sits over the person's left shoulder so the near phone and the far port part sideways
    face = norm((port[0] - EYE[0], port[1] - EYE[1], 0.0))
    left = cross((0, 0, 1), face)
    mid = lerp(pf.o, port, 0.45)
    if tall:
        e5 = add(EYE, add(mul(left, 0.17), add(mul(face, 0.10), (0, 0, -0.06))))
        aim5 = add(lerp(pf.o, port, 0.33), (0, 0, -0.10))     # tall: lean toward the phone so it stays in frame
        s5a = (e5, aim5, 4.0, 30.0)
        s5b = (add(e5, add(mul(face, -0.10), (0, 0, 0.03))), aim5, 4.0, 30.0)
    else:
        e5 = add(EYE, add(mul(left, 0.22), add(mul(face, 0.10), (0, 0, -0.05))))
        aim5 = add(mid, (0.0, 0.0, 0.03))
        s5a = (e5, aim5, 4.0, 32.0)
        s5b = (add(e5, add(mul(face, -0.12), (0, 0, 0.03))), aim5, 4.0, 32.0)
    keys = [
        (0.0, s1a), (T["shot2"] - dt, s1b),
        (T["shot2"], s2a), (T["thumbMove"][0] - 0.3, s2b),
        (T["thumbMove"][1] + 0.1, s3), (T["shot4"] - dt, s3b),
        (T["shot4"], s4), (T["shot5"] - dt, s4b),
        (T["shot5"], s5a), (24.0, s5b),
    ]
    return [(t, k[0], k[1], k[2], k[3]) for t, k in keys]


def focus_at(t, T, cam, aim, phone_c, port):
    """where the lens focuses: the shot's aim, except S5, which starts on the phone and racks to the open port"""
    if t >= T["shot5"]:
        k = ease(lin(t, T["shot5"] + 1.6, T["shot5"] + 2.8))
        return lerp(phone_c, port, k)
    if t < T["shot2"]:
        return port
    return aim


def cam_at(keys, t):
    """eased per segment (zero speed at every key), so a shot holds and a cut is one frame"""
    if t <= keys[0][0]:
        return keys[0][1:]
    if t >= keys[-1][0]:
        return keys[-1][1:]
    for i in range(len(keys) - 1):
        if t <= keys[i + 1][0]:
            break
    a, b = keys[i], keys[i + 1]
    k = ease((t - a[0]) / (b[0] - a[0]))
    # within a held shot the motion is a slow linear drift, not an ease (no stop-start)
    if b[0] - a[0] > 1.5:
        k = (t - a[0]) / (b[0] - a[0])
        k = 0.15 * ease(k) + 0.85 * k
    return (lerp(a[1], b[1], k), lerp(a[2], b[2], k), a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k)
