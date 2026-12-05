"""
Pure-Python geometry for the IR film (no bpy): the living room's layout, the phone and where it is held, the seated
EMWaver board, the TV remote and the left hand that holds it, the right hand's thumb tapping the app's buttons (all
metaball hands posed by IK), and the camera shots for both aspects. scene_ir.py builds Blender objects from it.
Copied from rig_tesla.py (vectors, frames, hand IK, the perpendicular plug and seated board) and adapted.

Frames:
  world   metres, z up, floor z = 0. The TV is on the wall at +y, the sofa faces it from -y; x to the viewer's right.
  phone   X across the screen (right), Y up the screen, Z out of the screen. Origin: the phone's centre.
  remote  X across its keys (right), Y along it to its IR window (+Y), Z out of its key face. Origin: its centre.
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



# ================================================================ the living room (world)
ROOM_X = (-2.9, 2.9)
ROOM_Y = (-2.7, 3.25)            # the TV wall is y = ROOM_Y[1]
CEIL = 2.6
# a 55-inch TV on the wall: the panel's outside size, the lit area, its centre and depth
TV_W, TV_H, TV_D = 1.232, 0.708, 0.026
TVS_W, TVS_H = 1.210, 0.681
TV_C = (0.0, ROOM_Y[1] - 0.045 - TV_D / 2, 1.16)
CONSOLE = ((0.0, ROOM_Y[1] - 0.24, 0.22), (1.90, 0.42, 0.44))       # centre, size: the low media unit under the TV
SOFA = {"x": 0.0, "w": 2.25, "front": -0.32, "depth": 0.98, "seat": 0.44, "back": 0.86, "arm": 0.62}
TABLE = ((0.05, 0.78), (1.15, 0.62), 0.42)                          # centre (x, y), size, top height
REMOTE_TABLE = (0.34, 0.70, math.radians(-24))                      # the remote on the table: x, y, yaw
LAMP = (1.45, -0.80)                                               # the floor lamp beside the sofa
WINDOW = (ROOM_X[0], 0.9, 1.35, 1.6, 1.5)                           # left wall: x, centre y, centre z, width, height

# the remote (a slim TV remote, no brand)
REM_W, REM_L, REM_T = 0.044, 0.176, 0.017
REM_KEYS = [    # (name, x, y, w, h, shape) on the key face (remote frame, metres); the power key top left
    ("power", -0.0115, 0.064, 0.0085, 0.0085, "round"),
    ("input", 0.0115, 0.064, 0.0085, 0.0085, "round"),
] + [(f"n{r * 3 + c + 1}", (c - 1) * 0.0125, 0.040 - r * 0.0105, 0.0095, 0.0068, "pill") for r in range(3) for c in range(3)] + [
    ("n0", 0.0, 0.0085, 0.0095, 0.0068, "pill"),
    ("vol", -0.0135, -0.026, 0.0085, 0.024, "pill"), ("ch", 0.0135, -0.026, 0.0085, 0.024, "pill"),
    ("mute", 0.0, -0.018, 0.0075, 0.0075, "round"),
    ("ok", 0.0, -0.055, 0.0110, 0.0110, "round"),
]
REM_KEY_H = 0.0013

# ================================================================ the phone and where it is held
PH_W, PH_H, PH_T, PH_R = 0.0715, 0.1470, 0.0080, 0.0105     # slab phone; corner radius
SCR_W, SCR_H, SCR_R = 0.0670, 0.1425, 0.0088                 # the glass's lit area
SCREEN_CSS = (390, 830)                                     # screen-tesla.html; the same aspect as SCR_W:SCR_H
PORT_W_PH, PORT_H_PH, PORT_DEPTH = 0.0089, 0.0033, 0.0068    # the phone's USB-C receptacle

# the person sits on the sofa, right of centre, the phone held out in front pointing at the TV; world space
EYE = (0.34, -0.66, 1.13)
PHONE_AT = (0.40, -0.30, 0.88)
PHONE_TILT = math.radians(62)      # the phone's top tipped from vertical (the screen faces up and back toward the eye)
PHONE_YAW = math.radians(0)        # its top (and the board's IR LED, pose D) pointed at the TV


def phone_frame(target=TV_C):
    f = norm((target[0] - PHONE_AT[0], target[1] - PHONE_AT[1], 0.0))      # facing the TV, level
    f = rot_axis(f, (0, 0, 1), PHONE_YAW)
    r = cross(f, (0, 0, 1))                                    # the person's right
    yp = add(mul((0, 0, 1), math.cos(PHONE_TILT)), mul(f, math.sin(PHONE_TILT)))
    zp = cross(r, yp)
    return Frame(PHONE_AT, r, yp, zp)


# ---------------------------------------------------------------- board in the phone frame
# board frame (tex_tesla.py): USB edge at Y=0, top face Z=0, parts on the top face.
# Pose "D" (Luis, 2026-11-08, .vidwork/plug-diagram-D.png; ported from rig_tesla.py board_frame, seated): a VERTICAL
# USB-C plug stands on the board's top face near the USB end (its axis the board's normal +Z, its wide side across the
# board's width X). Plugged in, the board lies flat under the phone's bottom edge (its plane perpendicular to the
# phone's long axis), top face (parts, plug) up toward the phone, its LONG axis along the screen's normal: the USB end
# just past the phone's back, the prongs end standing out ~45 mm in front of the screen, like a little flag.
# So the IR LED and receiver look along the phone's +Y, over the glass and past the phone's top: the phone's top is
# pointed at the TV.
BOARD_TH = 0.001
PLUG_X, PLUG_Y = 0.0, -0.0050       # the plug's axis on the top face (board frame): the USB edge 1 mm past the back
PLUG_W, PLUG_T = 0.00825, 0.0024    # the tongue that goes into the port (wide x thick)
PLUG_COLLAR = 0.0016                # the plug's shell between the board's top face and the phone when seated
PLUG_IN = 0.0066                    # the tongue's length into the port
GAP = 0.0002                        # the collar's top to the phone's bottom face when seated
PLUG_BODY = PLUG_COLLAR             # the plug's wide shell on the top face (the Link's stops under its case's plate)
BOARD_X = (1.0, 0.0, 0.0)           # seated board axes in the phone frame
BOARD_Y = (0.0, 0.0, -1.0)
BOARD_Z = (0.0, 1.0, 0.0)
IR_AXIS = BOARD_Z                   # the IR LED's beam and the receiver's window (phone frame)


def board_frame(t=0.0, T=None):
    """the seated board's frame in the phone frame (rig_tesla.board_frame past plugSeated; it never moves here)"""
    foot = (0.0, -PH_H / 2 - GAP - PLUG_COLLAR, 0.0)      # the plug's foot (top face, plug axis)
    o = sub(foot, add(mul(BOARD_X, PLUG_X), mul(BOARD_Y, PLUG_Y)))
    return Frame(o, BOARD_X, BOARD_Y, BOARD_Z)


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


def board_seated():
    """the board plugged in: it never moves in this film"""
    return board_frame()


def board_point(p):
    """a board-frame point -> phone frame"""
    return board_seated().p(p)


BOARD_LED = board_point((-0.0091, -0.0433, 0.0023))     # the IR LED's lens (board.json U2), phone frame


def use_board(rig):
    """the EMWaver Link (tex_link.py's board.json "rig"): the same pose D, with its face plug's place on the board, the
    case's 2.7 mm plate between its top face and the phone (collar), its IR LED. The old board's board.json has no "rig"
    and keeps the values above."""
    global PLUG_X, PLUG_Y, PLUG_COLLAR, PLUG_BODY, BOARD_LED, S4_DY
    PLUG_X, PLUG_Y = rig["plug"]
    PLUG_COLLAR, PLUG_BODY = rig["collar"], rig["body"]
    BOARD_LED = board_point(tuple(rig["irled"]))
    S4_DY = -0.005      # its case reaches 2.5 mm further below the phone: the S4 close aims 5 mm lower to keep it whole


# ---------------------------------------------------------------- the right hand: holds the phone, its thumb taps
RH_WRIST = (0.068, -0.064, -0.028)      # phone frame
RH_KNUCKLE = (-0.002, -0.008, -0.0165)  # where the middle knuckle points from the wrist
RH_BACK = (0.05, 0.10, -1.0)             # the back of the hand faces away; the palm holds the phone's back
RH_FOREARM = (0.30, -0.70, 0.62)
SCR_THUMB_Z = PH_T / 2 + THUMB_RAD[2] * 0.93      # the thumb pad just touches the glass
THUMB_REST = (0.0215, -0.052, 0.0175)              # hovering over the lower right of the glass


def hand_frame_from(W, knuckle, back):
    X = norm(sub(knuckle, W))
    Y = norm(cross(back, X))
    return Frame(W, X, Y, cross(X, Y))


def css_to_phone(cx, cy, css=(390, 830)):
    """a point on the screen page (CSS px) -> the glass in the phone frame (x, y)"""
    return ((cx / css[0] - 0.5) * SCR_W, (0.5 - cy / css[1]) * SCR_H)


SHIFT_X, SHIFT_Y = (0.004, 0.036), (-0.012, 0.060)    # reach thresholds and the most the hand slides
SHIFT_DOWN = (-0.030, 0.030)                          # and down, for a tap close to the thumb's root


def hand_shift(t, taps):
    """how far (m) the holding hand slides along the phone (left, up) to reach a tap far from the thumb, eased in and
    out round each tap (the fingers stay on the edge)"""
    dx = dy = 0.0
    for tt, (x, y) in taps:
        nx = clamp(SHIFT_X[0] - x, 0.0, SHIFT_X[1])
        ny = clamp(y - SHIFT_Y[0], 0.0, SHIFT_Y[1]) - clamp(SHIFT_DOWN[0] - y, 0.0, SHIFT_DOWN[1])
        if nx or ny:
            k = ease(lin(t, tt - 0.9, tt - 0.25)) * (1 - ease(lin(t, tt + 0.3, tt + 1.0)))
            dx = min(dx, -nx * k)
            dy = dy + ny * k
    return dx, dy


def right_hand_frame(t, taps):
    dx, dy = hand_shift(t, taps)
    d = (dx, dy, 0.0)
    return hand_frame_from(add(RH_WRIST, d), add(RH_KNUCKLE, d), RH_BACK), dy


def thumb_tip(t, taps):
    """the thumb tip (phone frame) for the taps [(t, (x, y))]: hover, press at t, lift, glide to the next"""
    above = [(x + 0.004, y + 0.003, 0.0165) for _, (x, y) in taps]      # hovers toward the top: clear of the board
    press = [(x, y, SCR_THUMB_Z) for _, (x, y) in taps]
    ts = [tt for tt, _ in taps]
    if not taps or t < ts[0] - 0.85:
        return THUMB_REST
    for i, tt in enumerate(ts):
        prev_end = ts[i - 1] + 0.30 if i else ts[0] - 0.85
        start = prev_end if i == 0 else max(prev_end, tt - 0.85)
        frm = THUMB_REST if i == 0 else above[i - 1]
        if t < start:
            return frm
        if t < tt - 0.16:
            return lerp(frm, above[i], ease(lin(t, start, tt - 0.16)))
        if t < tt:
            return lerp(above[i], press[i], ease(lin(t, tt - 0.16, tt)))
        if t < tt + 0.08:
            return press[i]
        if t < tt + 0.30:
            return lerp(press[i], above[i], ease(lin(t, tt + 0.08, tt + 0.30)))
        if i + 1 < len(ts) and t < ts[i + 1] - 0.16:
            continue
        if i + 1 == len(ts):
            return lerp(above[i], THUMB_REST, ease(lin(t, tt + 0.30, tt + 1.1)))
    return THUMB_REST


def right_hand_pose(t, taps):
    """fingertips curl round the left edge of the phone, spaced down it; the thumb taps"""
    _, dy = right_hand_frame(t, taps)
    edge_x = -PH_W / 2 - 0.0062
    tips = {
        "index": (edge_x + 0.0012, 0.030 + dy, -0.0012),
        "middle": (edge_x, 0.010 + dy, -0.0008),
        "ring": (edge_x + 0.0010, -0.010 + dy, -0.0012),
        "pinky": (edge_x + 0.0045, -0.030 + dy, -0.0040),
    }
    tip = thumb_tip(t, taps)
    sway = 0.0007 * math.sin(t * 1.3)
    tip = (tip[0] + sway, tip[1], tip[2])
    return {"tips": tips, "thumb": {"tip": tip, "pole": (0.25, -0.1, 1.0)}, "forearm": RH_FOREARM}


# ---------------------------------------------------------------- the TV remote and the left hand holding it
# The board's IR receiver (U1) and IR LED (U2, near the hanging board's far end) are top-view parts on the board's
# face, board +Z, which in pose C is the phone's -X: both look out of the phone's LEFT side. So the phone is held
# turned (PHONE_YAW) with its left side toward the TV, the screen still up toward the eye, and the remote is pointed
# at the receiver from the phone's left.
REM_AIM_TIP = (-0.025, -0.035, 0.046)      # the remote's IR window when aimed (phone frame): over the glass, facing the board's parts
REM_FACE = (0.0, 0.30, 1.0)                # its key face turned this way (phone frame), toward the eye


def remote_frame_aimed(rx):
    """the remote's frame in the phone frame, its tip at REM_AIM_TIP pointing at the receiver rx"""
    y = norm(sub(rx, REM_AIM_TIP))
    z = norm(sub(REM_FACE, mul(y, dot(REM_FACE, y))))
    x = cross(y, z)
    return Frame(sub(REM_AIM_TIP, mul(y, REM_L / 2)), x, y, z)


def remote_frame(t, T, rx):
    """in (from below-left, off the frame) -> aimed -> out again; a small nod as the thumb presses"""
    f = remote_frame_aimed(rx)
    kin = ease_out(lin(t, *T["remoteIn"]))
    kout = ease(lin(t, *T["remoteOut"]))
    away = (1 - kin) + kout
    off = (-0.06 * away, -0.10 * away, 0.05 * away)
    nod = 0.0015 * math.exp(-((t - T["remotePress"]) / 0.12) ** 2)
    o = add(add(f.o, off), mul(f.z, -nod))
    return Frame(o, f.x, f.y, f.z)


# a right-hand grip of the remote (in the remote frame), mirrored across its X = 0 plane into the left hand
LG_WRIST = (0.0755, -0.0112, -0.0445)       # found by .vidwork/blender-ir/search_lg.py
LG_KNUCKLE = (-0.029, 0.0288, -0.0347)
LG_BACK = (0.189, 0.078, -1.14)
LG_FOREARM = (0.30, -0.75, 0.55)
REM_POWER = next((x, y) for n, x, y, w, h, s in REM_KEYS if n == "power")


def _m(v):
    return (-v[0], v[1], v[2])


def left_hand(t, T, rf):
    """(hand frame, pose) of the left hand holding the remote rf (phone frame), thumb over / on the power key"""
    X = norm(sub(_m(LG_KNUCKLE), _m(LG_WRIST)))
    Y = norm(cross(_m(LG_BACK), X))
    hf = rf.compose(Frame(_m(LG_WRIST), X, Y, cross(X, Y)))
    edge = REM_W / 2 + 0.0058
    tips_r = {
        "index": (-edge + 0.0008, 0.050, -0.0030),
        "middle": (-edge, 0.030, -0.0030),
        "ring": (-edge + 0.0010, 0.012, -0.0034),
        "pinky": (-edge + 0.0040, -0.006, -0.0060),
    }
    tips = {k: rf.p(_m(v)) for k, v in tips_r.items()}
    px, py = REM_POWER
    press = (px, py, REM_T / 2 + REM_KEY_H + THUMB_RAD[2] * 0.93)
    hover = (px - 0.002, py - 0.006, press[2] + 0.010)
    k = math.exp(-((t - T["remotePress"]) / 0.13) ** 4)
    tip = rf.p(lerp(hover, press, k))
    return hf, {"tips": tips, "thumb": {"tip": tip, "pole": rf.d(_m((0.25, -0.1, 1.0))), "lean": 0.55},
                "forearm": rf.d(_m(LG_FOREARM))}

# ================================================================ camera plan
# phone close-ups (pose D, as the Tesla film's tap shot): from the phone's left (azimuth) and from ABOVE the board's
# plane, toward the phone's top (negative elevation): the screen reads upright and the board standing out of its
# bottom edge shows its parts face, the IR LED at the prong end
CAM_AZ, CAM_EL = math.radians(16), math.radians(-20)
S4_DY = 0.0         # S4's aim moved down the phone (use_board: the Link)
UP_PHONE = 0.7      # how far a phone shot's roll reference leans from world up to the phone's long axis


def shots(aspect, pf, T, taps, rx, fps=30):
    """camera keys [(t, cam, aim, fstop, lens, focus)] in world space; a cut is two keys one frame apart.
    pf: the phone Frame in world; taps: [(t, (x, y))] on the glass (phone frame); rx: the IR receiver (phone frame)"""
    P = pf.p
    dt = 1.0 / fps
    tall = aspect == "9x16"
    tap_at = {round(t, 2): xy for t, xy in taps}

    def phone_cam(aim, dist, side=0.0, az=CAM_AZ, el=CAM_EL):
        return (aim[0] + side - dist * math.sin(az) * math.cos(el), aim[1] - dist * math.sin(el), aim[2] + dist * math.cos(az) * math.cos(el))

    # up: the camera's roll reference; phone shots lean it toward the phone's long axis so the screen sits upright
    # (seen from above, world up alone leaves the phone lying diagonal)
    ph_up = norm(lerp((0.0, 0.0, 1.0), pf.d((0.0, 1.0, 0.0)), UP_PHONE))

    def ph(cam, aim, fst, lens, focus=None):
        return (P(cam), P(aim), fst, lens, P(focus if focus else aim), ph_up)

    def world(cam, aim, fst, lens, focus=None):
        return (cam, aim, fst, lens, focus if focus else aim, (0.0, 0.0, 1.0))
    tv = TV_C
    table_remote = (REMOTE_TABLE[0], REMOTE_TABLE[1], TABLE[2])
    # S1: the room, the dark TV, the remote on the coffee table (nobody yet)
    if tall:
        s1a = world((-0.55, -1.95, 1.22), (0.05, 1.6, 0.72), 5.6, 22.0, table_remote)
        s1b = world((-0.45, -1.78, 1.20), (0.05, 1.6, 0.72), 5.6, 22.0, table_remote)
    else:
        s1a = world((-1.30, -2.05, 1.30), (0.12, 1.9, 0.78), 5.6, 26.0, table_remote)
        s1b = world((-1.12, -1.86, 1.27), (0.12, 1.9, 0.78), 5.6, 26.0, table_remote)
    # S2: the phone, the board under it, the Learn tab; the thumb taps Start listening
    a2 = (0.0, -0.040, 0.010)
    d2 = 0.30 if tall else 0.40
    s2a = ph(phone_cam(a2, d2 + 0.02, 0.012), a2, 5.6, 50.0)
    s2b = ph(phone_cam(a2, d2, 0.004), a2, 5.6, 50.0)
    # S3: the remote comes in over the glass and is pointed at the board's receiver; seen from the left, a little toward
    # the TV side, so the board's parts face and the remote's nose are both in frame
    a3 = lerp(rx, REM_AIM_TIP, 0.50)
    c3 = add(a3, (0.19, 0.13, 0.13)) if not tall else add(a3, (0.16, 0.12, 0.13))
    s3a = ph(c3, a3, 8.0, 40.0, rx)
    s3b = ph(add(c3, (-0.015, -0.012, -0.012)), a3, 8.0, 40.0, rx)
    # S4: the screen close: decoded, Power, Save key, the Remote tab, Power
    a4 = (0.0, -0.025 + S4_DY, 0.006)
    d4 = 0.30 if tall else 0.36
    s4a = ph(phone_cam(a4, d4, -0.006, math.radians(16), math.radians(-14)), a4, 5.6, 50.0)
    s4b = ph(phone_cam(a4, d4 - 0.025, 0.004, math.radians(14), math.radians(-14)), a4, 5.6, 50.0)
    # S4b: wider, the hanging board in frame: the Remote tab, then Power and the LED's pulse
    a4w = (0.0, -0.045, 0.012)
    d4w = 0.40 if tall else 0.50
    s4c = ph(phone_cam(a4w, d4w, 0.0, math.radians(18), math.radians(-22)), a4w, 5.6, 50.0)
    s4d = ph(phone_cam(a4w, d4w - 0.03, 0.004, math.radians(16), math.radians(-22)), a4w, 5.6, 50.0)
    # S4r: the reverse, from the TV side, low and close: the board's parts face, the thumb on Power, the LED's pulse
    led = BOARD_LED
    a4r = lerp(led, (0.0, -0.040, 0.012), 0.5)
    c4r = add(a4r, (0.06, 0.24, 0.13)) if not tall else add(a4r, (0.05, 0.21, 0.12))
    s4r = ph(c4r, a4r, 4.0, 60.0, led)
    s4s = ph(add(c4r, (-0.015, -0.025, 0.004)), a4r, 4.0, 60.0, led)
    s4r, s4s = s4r[:5] + ((0.0, 0.0, 1.0),), s4s[:5] + ((0.0, 0.0, 1.0),)     # looking back along the phone: world up
    # S5: over the shoulder, phone low right, the TV comes on
    e5 = add(pf.o, (0.08, -0.20, 0.13))
    aim5 = (lerp(pf.o, tv, 0.25)[0], lerp(pf.o, tv, 0.25)[1], 0.75 if not tall else 0.66)
    s5a = world(e5, aim5, 5.6, 22.0 if not tall else 20.0, tv)
    s5b = world(add(e5, (-0.01, 0.03, -0.005)), aim5, 5.6, 22.0 if not tall else 20.0, tv)
    # S6 / S8: close on the thumb and the key
    def key_shot(xy, side):
        a = (xy[0] * 0.5, -0.050, 0.010)        # the key and the board standing at the bottom edge both in frame
        d = 0.33 if not tall else 0.30
        return (ph(phone_cam(a, d, side, math.radians(16), math.radians(-18)), a, 6.3, 50.0),
                ph(phone_cam(a, d - 0.015, side * 0.6, math.radians(14), math.radians(-18)), a, 4.0, 50.0))
    vol = [xy for t, xy in taps if abs(t - 15.0) < 1.5][0] if taps else (-0.025, -0.005)
    chx = [xy for t, xy in taps if t > T["shot8"]][0] if taps else (0.025, -0.005)
    s6a, s6b = key_shot(vol, -0.02)
    s8a, s8b = key_shot(chx, 0.02)
    # S7: the TV from the sofa, the phone's top edge low in the frame: the volume bar steps up
    e7 = add(EYE, (0.03, 0.02, 0.03))
    aim7 = (tv[0] + 0.06, tv[1], tv[2] - (0.12 if not tall else 0.45))
    s7a = world(e7, aim7, 4.0, 46.0 if not tall else 30.0, tv)
    s7b = world(add(e7, (0.0, 0.08, 0.0)), aim7, 4.0, 46.0 if not tall else 30.0, tv)
    # S9: the channel changes; the wide, the phone pointed at the lit TV, held to the end
    e9 = add(pf.o, (0.11, -0.27, 0.17))
    aim9 = (lerp(pf.o, tv, 0.30)[0], lerp(pf.o, tv, 0.30)[1], 0.82 if not tall else 0.72)
    s9a = world(e9, aim9, 5.6, 22.0 if not tall else 20.0, tv)
    s9b = world(add(e9, (0.03, -0.12, 0.05)), aim9, 5.6, 22.0 if not tall else 20.0, tv)
    end = 28.0
    keys = [
        (0.0, s1a), (T["shot2"] - dt, s1b),
        (T["shot2"], s2a), (T["shot3"] - dt, s2b),
        (T["shot3"], s3a), (T["shot4"] - dt, s3b),
        (T["shot4"], s4a), (T["shot4b"] - dt, s4b),
        # the reverse S4r (from the TV side) showed the screen upside down past the standing board and read as a
        # remote's keypad: dropped; S4b holds through the Power tap and the LED's pulse instead
        (T["shot4b"], s4c), (T["shot5"] - dt, s4d),
        (T["shot5"], s5a), (T["shot6"] - dt, s5b),
        (T["shot6"], s6a), (T["shot7"] - dt, s6b),
        (T["shot7"], s7a), (T["shot8"] - dt, s7b),
        (T["shot8"], s8a), (T["shot9"] - dt, s8b),
        (T["shot9"], s9a), (end, s9b),
    ]
    return [(t,) + k for t, k in keys]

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
    return (lerp(a[1], b[1], k), lerp(a[2], b[2], k), a[3] + (b[3] - a[3]) * k, a[4] + (b[4] - a[4]) * k, lerp(a[5], b[5], k),
            norm(lerp(a[6], b[6], k)))
