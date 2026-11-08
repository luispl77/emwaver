"""
Pure-Python geometry for the garage film (no bpy): the garage door's track and panels, the phone and where it is held,
the EMWaver board seated in its USB-C port (the perpendicular plug), the garage remote, and the two hands as metaball
elements posed by IK. scene_garage.py builds Blender objects from it. The vectors, Frame and the hand model are
rig_tesla.py's (copied, not imported: another film owns that file).

Frames:
  world   metres, z up, ground z = 0. The house front is the plane y = 0, outside y < 0; the door is centred on x = 0.
  phone   X across the screen (right), Y up the screen, Z out of the screen. Origin: the phone's centre.
  hand    X wrist -> fingers, Z the back of the hand, Y toward the thumb (right hand; the left hand mirrors Y).
  fob     the garage remote: X across, Y along (+Y the LED end), Z out of the button face.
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


# ================================================================ the house front and the garage door
# world: metres, z up, ground z = 0; the house's front wall is the plane y = 0 (outside is y < 0), the door centred on x = 0.
OPEN_W, OPEN_H = 2.50, 2.15          # the door opening in the wall
WALL_T = 0.22                        # wall thickness (the jambs' depth)
DOOR_Y = WALL_T + 0.03               # the door panels' outer face, just inside the wall
PANEL_N, PANEL_H, PANEL_T = 4, 0.545, 0.042
DOOR_W = OPEN_W + 0.10               # the door overlaps the opening on both sides
TRACK_H0, TRACK_R = 2.22, 0.40       # the track: up to TRACK_H0, a quarter circle of TRACK_R, then level into the garage
OPEN_MAX = 2.12                      # how far the door's bottom edge travels along the track when fully open
ROOM = (-2.9, 2.9, 6.2, 2.85)        # the garage inside: x from, x to, depth (y), ceiling height
SCONCE_X, SCONCE_Z = 1.72, 2.05      # wall lights either side of the door


def track(s):
    """a point (y, z) on the door track at arc length s from the floor, and the unit tangent (dy, dz)"""
    if s <= TRACK_H0:
        return (DOOR_Y, s), (0.0, 1.0)
    q = math.pi / 2 * TRACK_R
    if s <= TRACK_H0 + q:
        th = (s - TRACK_H0) / TRACK_R
        return (DOOR_Y + TRACK_R * (1 - math.cos(th)), TRACK_H0 + TRACK_R * math.sin(th)), (math.sin(th), math.cos(th))
    return (DOOR_Y + TRACK_R + (s - TRACK_H0 - q), TRACK_H0 + TRACK_R), (1.0, 0.0)


def door_panels(k):
    """k: 0 closed .. 1 open. Per panel (bottom first): centre (x, y, z), its up axis and its outward normal (world).
    Each panel is the chord between its bottom and top edges on the track, the outer face toward the outside."""
    o = OPEN_MAX * k
    out = []
    for i in range(PANEL_N):
        (yb, zb), _ = track(o + i * PANEL_H)
        (yt, zt), _ = track(o + (i + 1) * PANEL_H)
        up = norm((0.0, yt - yb, zt - zb))
        n = (0.0, -up[2], up[1])           # outward: -y when the panel is upright, -z (down) when it is level overhead
        c = (0.0, (yb + yt) / 2 + PANEL_T / 2 * up[2], (zb + zt) / 2 - PANEL_T / 2 * up[1])
        out.append((c, up, n))
    return out


# ================================================================ the garage remote (keyfob)
# fob frame: origin the body's centre, X across its width, Y along its length (+Y the end with the LED), Z out of the
# button face. The left hand holds it, the thumb on the top button.
FOB_W, FOB_L, FOB_T, FOB_R = 0.034, 0.056, 0.0125, 0.011
FOB_BTN = [(0.0, 0.0075, 0.0058), (0.0, -0.0105, 0.0058)]     # (x, y, radius) of the two round buttons
FOB_LED = (0.0, 0.0215)
FOB_PRESS = 0.0007                                            # how far the button goes in


# ================================================================ the phone and where it is held
PH_W, PH_H, PH_T, PH_R = 0.0715, 0.1470, 0.0080, 0.0105     # slab phone; corner radius
SCR_W, SCR_H, SCR_R = 0.0670, 0.1425, 0.0088                 # the glass's lit area
SCREEN_CSS = (390, 830)                                     # screen-garage.html; the same aspect as SCR_W:SCR_H
PORT_W_PH, PORT_H_PH, PORT_DEPTH = 0.0089, 0.0033, 0.0068    # the phone's USB-C receptacle

# the person stands on the driveway a few metres out, facing the closed door; eye and phone in world space
EYE = (0.42, -3.55, 1.62)
PHONE_AT = (0.36, -3.22, 1.29)
PHONE_TILT = math.radians(28)      # top of the phone tipped away from the eye, from vertical
PHONE_YAW = math.radians(6)        # a little turn so the hand side reads
DOOR_AIM = (0.0, 0.0, 1.0)


def phone_frame(target=DOOR_AIM):
    f = norm((target[0] - EYE[0], target[1] - EYE[1], 0.0))      # facing the door, level
    f = rot_axis(f, (0, 0, 1), PHONE_YAW)
    r = cross(f, (0, 0, 1))                                    # the person's right
    yp = add(mul((0, 0, 1), math.cos(PHONE_TILT)), mul(f, math.sin(PHONE_TILT)))
    zp = cross(r, yp)
    return Frame(PHONE_AT, r, yp, zp)


def css_to_phone(x, y):
    """a point on screen-garage.html (CSS px from the top left) -> the glass in the phone frame (x, y)"""
    return ((x / SCREEN_CSS[0] - 0.5) * SCR_W, (0.5 - y / SCREEN_CSS[1]) * SCR_H)


# ---------------------------------------------------------------- board in the phone frame
# board frame (tex_tesla.py): USB edge at Y=0, top face Z=0, parts on the top face.
# Pose "D" (Luis confirmed, #hertz 2026-11-08; ported from rig_tesla.py 205-238 / scene_tesla.py 693-717): a VERTICAL
# USB-C plug stands on the board's top face near the USB end (its axis the board's normal +Z, its wide side across the
# board's width X). Plugged in, the board lies flat under the phone's bottom edge (its plane perpendicular to the
# phone's long axis), top face (parts, plug) up toward the phone, its LONG axis along the screen's normal: the USB end
# just past the phone's back, the prongs/antenna end standing out ~45 mm in front of the screen. In the garage film it
# is seated for the whole film.
BOARD_TH = 0.001
PLUG_X, PLUG_Y = 0.0, -0.0050       # the plug's axis on the top face (board frame): the USB edge 1 mm past the back
PLUG_W, PLUG_T = 0.00825, 0.0024    # the tongue that goes into the port (wide x thick)
PLUG_COLLAR = 0.0016                # the plug's shell between the board's top face and the phone when seated
PLUG_IN = 0.0066                    # the tongue's length into the port
GAP = 0.0002                        # the collar's top to the phone's bottom face when seated
BOARD_X = (1.0, 0.0, 0.0)           # seated board axes in the phone frame
BOARD_Y = (0.0, 0.0, -1.0)
BOARD_Z = (0.0, 1.0, 0.0)
BOARD_LEN = 0.0496                  # USB edge (board y = 0) to the far end (board y = -BOARD_LEN)


def board_frame(t=None, T=None):
    """the board's frame in the phone frame (seated)"""
    foot = (0.0, -PH_H / 2 - GAP - PLUG_COLLAR, 0.0)
    o = sub(foot, add(mul(BOARD_X, PLUG_X), mul(BOARD_Y, PLUG_Y)))
    return Frame(o, BOARD_X, BOARD_Y, BOARD_Z)


def plug_frame():
    """the USB-C plug's frame in the phone frame: origin its foot on the board's top face, +Z its axis into the phone,
    +Y its wide side (across the board's width = the port's wide side, the phone's X)"""
    bf = board_frame()
    return Frame(bf.p((PLUG_X, PLUG_Y, 0.0)), mul(bf.y, -1.0), bf.x, bf.z)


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


# ---------------------------------------------------------------- keyed paths
def keyed(keys, t):
    """keys [(t, value-tuple)], eased between neighbours, held outside"""
    if t <= keys[0][0]:
        return keys[0][1]
    for (ta, a), (tb, b) in zip(keys, keys[1:]):
        if t <= tb:
            k = ease((t - ta) / (tb - ta)) if tb > ta else 1.0
            return tuple(x + (y - x) * k for x, y in zip(a, b))
    return keys[-1][1]


# ---------------------------------------------------------------- the right hand: holds the phone, the thumb taps and swipes
RH_SHIFT = (0.0, 0.016, 0.0)            # the grip sits a little higher than the Tesla film's: Record is high on the screen
RH_WRIST = add((0.068, -0.064, -0.028), RH_SHIFT)       # phone frame
RH_KNUCKLE = add((-0.002, -0.008, -0.0165), RH_SHIFT)   # where the middle knuckle points from the wrist
RH_BACK = (0.05, 0.10, -1.0)             # the back of the hand faces away; the palm holds the phone's back
SCR_THUMB_Z = PH_T / 2 + THUMB_RAD[2] * 0.93      # the thumb pad just touches the glass
HERO_THUMB = (0.036, -0.012, SCR_THUMB_Z + 0.001)   # the waveform shot: the thumb rests on the right rim, above the plot


def right_hand_frame(pf=None):
    """the right hand holding the phone from behind and the right edge, in the phone frame"""
    W = RH_WRIST
    X = norm(sub(RH_KNUCKLE, W))
    Y = norm(cross(RH_BACK, X))
    Zh = cross(X, Y)
    return Frame(W, X, Y, Zh)


def thumb_keys(T, U):
    """the thumb tip's path on and over the glass (phone frame): tap Record, swipe the page up, tap Replay"""
    def centre(r):
        return css_to_phone(r[0] + r[2] / 2, r[1] + r[3] / 2)
    rest = (0.0215, -0.040, 0.0175)
    rx, ry = centre(U["recordBtn"])
    px, py = centre(U["replayBtn"])
    sx, sy = css_to_phone(*U["swipeFrom"])
    ex, ey = css_to_phone(U["swipeFrom"][0] - 6, U["swipeFrom"][1] - U["swipeDrag"])
    hov = 0.0165
    z = SCR_THUMB_Z
    tr, tp = T["tapRec"], T["tapReplay"]
    s0, s1 = T["swipe"]
    return [
        (0.0, rest), (T["thumbMove"][0], rest),
        (T["thumbMove"][1], (rx + 0.004, ry - 0.004, hov)), (tr - 0.16, (rx + 0.004, ry - 0.004, hov)),
        (tr, (rx, ry, z)), (tr + 0.08, (rx, ry, z)),
        (tr + 0.50, lerp((rx + 0.004, ry - 0.004, hov), rest, 0.6)),
        # through the waveform close-up (S4) the thumb rests on the right rim, off the plot
        (T["shot4"] - 0.45, HERO_THUMB), (T["shot5"] + 0.15, HERO_THUMB), (s0 - 0.55, rest),
        (s0 - 0.10, (sx + 0.002, sy - 0.003, hov - 0.004)), (s0, (sx, sy, z)),
        (s1, (ex, ey, z)), (s1 + 0.22, (ex - 0.002, ey + 0.004, hov)),
        (T["thumbReplay"][0], lerp((ex, ey, hov), rest, 0.4)),
        (T["thumbReplay"][1], (px + 0.004, py - 0.004, hov)), (tp - 0.16, (px + 0.004, py - 0.004, hov)),
        (tp, (px, py, z)), (tp + 0.08, (px, py, z)),
        (tp + 0.55, lerp((px + 0.004, py - 0.004, hov), rest, 0.5)), (tp + 1.6, rest),
    ]


def right_hand_pose(t, T, U):
    edge_x = -PH_W / 2 - 0.0062
    dy = RH_SHIFT[1]
    tips = {
        "index": (edge_x + 0.0012, 0.030 + dy, -0.0012),
        "middle": (edge_x, 0.010 + dy, -0.0008),
        "ring": (edge_x + 0.0010, -0.010 + dy, -0.0012),
        "pinky": (edge_x + 0.0045, -0.030 + dy, -0.0040),
    }
    tip = keyed(thumb_keys(T, U), t)
    if tip[2] > SCR_THUMB_Z + 0.001:       # a breath of motion while it hovers, never while it touches
        tip = (tip[0] + 0.0007 * math.sin(t * 1.3), tip[1], tip[2])
    return {"tips": tips, "thumb": {"tip": tip, "pole": (0.25, -0.1, 1.0)}, "forearm": RH_FOREARM}


# ---------------------------------------------------------------- the left hand and the garage remote
FOB_REST = ((-0.080, -0.135, 0.034), (0.30, 0.95, 0.05), (-0.20, 0.25, 1.0))      # centre, length axis, face normal
FOB_NEAR = ((-0.050, -0.101, 0.030), (0.35, 0.93, 0.0), (-0.15, 0.30, 1.0))       # beside the board, left of its far end
FOB_LOW = ((-0.068, -0.125, 0.034), (0.30, 0.95, 0.02), (-0.18, 0.28, 1.0))
FOB_AWAY = (-0.07, -0.20, 0.06)                                                    # where it goes (offset) when put away


def fob_frame(t, T):
    """the remote's frame in the phone frame"""
    keys = [(0.0, FOB_REST), (T["fobMove"][0], FOB_REST), (T["fobMove"][1], FOB_NEAR), (T["fobBack"][0], FOB_NEAR),
            (T["fobBack"][1], FOB_LOW)]
    flat = [(tk, v[0] + v[1] + v[2]) for tk, v in keys]
    v = keyed(flat, t)
    c, ya, za = v[0:3], v[3:6], v[6:9]
    away = ease(lin(t, *T["leftOut"]))
    c = add(c, mul(FOB_AWAY, away))
    ya = rot_axis(norm(ya), (0, 0, 1), -0.9 * away)
    # the hand is never quite still
    c = add(c, (0.0012 * math.sin(t * 1.1 + 0.4), 0.0010 * math.sin(t * 0.8 + 1.2), 0.0008 * math.sin(t * 1.5)))
    y = norm(ya)
    x = norm(cross(y, za))
    z = cross(x, y)
    return Frame(c, x, y, z)


# the left hand in the remote's frame (found by .vidwork/blender-garage/search_fob.py)
LF_X = (-0.2, 0.647, -0.736)          # wrist -> fingers
LF_BACK = (-0.836, -0.108, -0.539)    # the back of the hand
LF_OFF = (0.0043, -0.1015, 0.0561)    # the wrist from the remote's centre
LF_LEAN = 0.562
LF_TIPS = {"index": (-0.004, 0.004), "middle": (-0.004, -0.013)}        # finger pads on the back face (fob x, y)
LF_CURL = {"ring": (1.25, 1.25), "pinky": (1.35, 1.25)}


def left_hand_frame(t, T):
    ff = fob_frame(t, T)
    X = norm(ff.d(LF_X))
    Y = norm(cross(ff.d(LF_BACK), X))
    Zh = cross(X, Y)
    return Frame(ff.p(LF_OFF), X, Y, Zh), ff


def fob_press(t, T):
    """0..1: the top button pressed (the LED is lit while it is held)"""
    a, b = T["press"]
    return ease(lin(t, a - 0.08, a)) * (1 - ease(lin(t, b, b + 0.08)))


def left_hand_pose(t, T, hf, ff):
    bx, by, br = FOB_BTN[0]
    k = fob_press(t, T)
    thumb = ff.p((bx, by - 0.001, FOB_T / 2 + THUMB_RAD[2] * 0.90 + 0.0025 * (1 - k) - FOB_PRESS * k))
    tips = {n: ff.p((x, y, -FOB_T / 2 - FINGERS[n][2][2] * 0.92)) for n, (x, y) in LF_TIPS.items()}
    return {"tips": tips, "curl": dict(LF_CURL), "thumb": {"tip": thumb, "lean": LF_LEAN}, "forearm": LH_FOREARM}


# ---------------------------------------------------------------- forearms (phone frame): from each wrist toward the body
RH_FOREARM = (0.30, -0.70, 0.62)
LH_FOREARM = (-0.40, -0.70, 0.60)


# ================================================================ camera plan
# Pose D (as rig_tesla.py 508-530): the board stands out of the screen side under the phone, parts face up, so the
# close-ups sit CAM_ELEV above the screen normal (looking down onto its top face, the prongs toward the lens) and
# CAM_YAW to the phone's left. S3 (record) as the Tesla tap shot, S5 (replay: TX LED, ripple) nearer its plug shot.
CAM_ELEV = (math.radians(26), math.radians(28))
CAM_YAW = (math.radians(-14), math.radians(-16))
DOOR_C = (0.0, 0.0, 1.15)


def shots(aspect, pf, T, U, fps=30):
    """camera keys [(t, cam, aim, fstop, lens)] in world space; a cut is two keys one frame apart. pf: the phone Frame."""
    P = pf.p
    dt = 1.0 / fps
    tall = aspect == "9x16"
    def ph(cam, aim):
        return P(cam), P(aim)
    def phone_cam(aim, dist, side=0.0, elev=CAM_ELEV[0], yaw=CAM_YAW[0]):
        ce = math.cos(elev)
        return (aim[0] + side + dist * ce * math.sin(yaw), aim[1] + dist * math.sin(elev), aim[2] + dist * ce * math.cos(yaw))
    face = norm((DOOR_C[0] - EYE[0], DOOR_C[1] - EYE[1], 0.0))
    left = cross((0, 0, 1), face)
    # S1: the house front at dusk, the door shut, nobody there yet; a slow push
    if tall:
        s1a = ((-1.55, -7.9, 1.05), (0.15, 0.0, 1.55), 8.0, 24.0)
        s1b = ((-1.35, -7.3, 1.08), (0.15, 0.0, 1.50), 8.0, 24.0)
    else:
        s1a = ((-2.75, -7.6, 1.15), (0.25, 0.0, 1.35), 8.0, 30.0)
        s1b = ((-2.45, -7.0, 1.18), (0.25, 0.0, 1.32), 8.0, 30.0)
    # S2: over the left shoulder: the remote in the left hand, the phone in the right, the door soft behind
    # (chest height behind the phone, so the shut door stands soft behind it; probe: .vidwork/blender-garage/probe_cam.py.
    # The aim is kept at the phone's distance, along the line toward the door, so the focus stays on the phone.)
    def toward(cam, far, d=0.50):
        return add(cam, mul(norm(sub(far, cam)), d))
    if tall:
        e2 = (0.32, -3.70, 1.43)
        s2a = (e2, toward(e2, (0.34, -2.8, 1.02)), 3.2, 36.0)
        e2b = (0.31, -3.64, 1.41)
        s2b = (e2b, toward(e2b, (0.34, -2.8, 1.02), 0.45), 3.2, 36.0)
    else:
        e2 = (0.36, -3.76, 1.45)
        s2a = (e2, toward(e2, (0.10, -2.6, 1.02)), 3.2, 32.0)
        e2b = (0.345, -3.70, 1.43)
        s2b = (e2b, toward(e2b, (0.10, -2.6, 1.02), 0.45), 3.2, 32.0)
    # S3: the record: the screen, the board under it and the remote by the board's far end
    if tall:
        a3 = (-0.012, -0.058, 0.004); c3 = phone_cam(a3, 0.37, 0.004)
    else:
        a3 = (-0.024, -0.064, 0.010); c3 = phone_cam(a3, 0.58, 0.006)
    s3a = ph(c3, a3) + (5.6, 50.0)
    s3b = ph(phone_cam(a3, 0.53 if not tall else 0.34, 0.002, CAM_ELEV[0] * 0.7, CAM_YAW[0] * 0.9), a3) + (5.6, 50.0)
    # S4: the hero: the waveform on the glass, close
    px, py = css_to_phone(U["plot"][0] + U["plot"][2] / 2, U["plot"][1] + U["plot"][3] / 2)
    a4 = (px, py + 0.004, PH_T / 2)
    if tall:
        s4a = ph(phone_cam(a4, 0.20, 0.0, math.radians(14), math.radians(-6)), a4) + (4.0, 42.0)
        s4b = ph(phone_cam(a4, 0.185, 0.0, math.radians(12), math.radians(-3)), a4) + (4.0, 42.0)
    else:
        s4a = ph(phone_cam(a4, 0.16, 0.0, math.radians(14), math.radians(-7)), a4) + (4.0, 50.0)
        s4b = ph(phone_cam(a4, 0.145, 0.0, math.radians(12), math.radians(-3)), a4) + (4.0, 50.0)
    # S5: the replay: the remote goes, the swipe, the tap, the board sends
    if tall:
        a5 = (-0.008, -0.035, 0.0); c5 = phone_cam(a5, 0.33, 0.006, CAM_ELEV[1], CAM_YAW[1])
    else:
        a5 = (-0.012, -0.045, 0.0); c5 = phone_cam(a5, 0.40, 0.008, CAM_ELEV[1], CAM_YAW[1])
    s5a = ph(c5, a5) + (5.6, 50.0)
    s5b = ph(add(c5, (0.0, -0.004, -0.015)), a5) + (5.6, 50.0)
    # S6: over the shoulder, the phone low right, the door rolling up beyond; a slow pull back
    if tall:
        e6 = add(EYE, add(mul(left, 0.16), add(mul(face, 0.06), (0, 0, 0.0))))
        aim6 = add(lerp(pf.o, DOOR_C, 0.42), (0, 0, -0.05))
        s6a = (e6, aim6, 4.0, 26.0)
        s6b = (add(e6, add(mul(face, -0.14), (0, 0, 0.04))), aim6, 4.0, 26.0)
    else:
        e6 = add(EYE, add(mul(left, 0.24), add(mul(face, 0.06), (0, 0, 0.02))))
        aim6 = add(lerp(pf.o, DOOR_C, 0.5), (0, 0, 0.0))
        s6a = (e6, aim6, 4.0, 30.0)
        s6b = (add(e6, add(mul(face, -0.16), (0, 0, 0.05))), aim6, 4.0, 30.0)
    keys = [
        (0.0, s1a), (T["shot2"] - dt, s1b),
        (T["shot2"], s2a), (T["thumbMove"][0] - 0.25 - dt, s2b),
        (T["thumbMove"][0] - 0.25, s3a), (T["shot4"] - dt, s3b),
        (T["shot4"], s4a), (T["shot5"] - dt, s4b),
        (T["shot5"], s5a), (T["shot6"] - dt, s5b),
        (T["shot6"], s6a), (CFG_DURATION, s6b),
    ]
    return [(t, k[0], k[1], k[2], k[3]) for t, k in keys]


CFG_DURATION = 26.0


def focus_at(t, T, cam, aim, phone_c, door):
    """the shot's aim, except S1 (the door) and S6, which starts on the phone and racks to the door as it opens"""
    if t >= T["shot6"]:
        k = ease(lin(t, T["doorOpen"][0] - 0.1, T["doorOpen"][0] + 1.0))
        return lerp(phone_c, door, k)
    if t < T["shot2"]:
        return door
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
