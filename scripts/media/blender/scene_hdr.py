"""
EMWaver Blender films, header modules (Luís, 2026-12-05): the EMWaver board plugged into the phone exactly as in the IR
film (scene_ir.py / link.json: the board's upright USB-C plug in the phone's port, the board in its clear case under the
phone's bottom edge, the right hand holding the phone), and a module pressed straight onto the board's 2x4 GPIO header
CN1 (whose pinout is the nRF24L01+'s: 1 GND, 2 3.3V, 3 PB6, 4 PA14, 5 SCK, 6 MOSI, 7 MISO, 8 PB7):
  --film rfid   the EMWaver RFID module (MFRC522, antenna coil; 3 RST, 4 SDA, 8 IRQ), a card comes to its antenna and
                the RFID app's Card tab reads it (hdr_rfid.json, screen-hdr-rfid.html)
  --film nrf    the nRF24L01+ module, and "EMWaver 2.4 GHz" scans channels 0-125 (hdr_nrf.json, screen-hdr-nrf.html)
How: scene_ir.py is run (exec) up to its render section, unchanged, with the film's config (its IR keys past the end,
so the remote's hand never comes and the TV stays off); then hdr_modules.py adds the module, the card and CN1's
sockets, and this file swaps in its own lights, camera shots, per-frame state and render loop. The case is made a
clear film (it rendered smoky through refraction), CN1 and U4 plain black plastic (no photo streaks on their sides).

Run (Blender 4.5 LTS, on the render box):
  blender -b -P scene_hdr.py -- --film rfid|nrf --screen DIR --tex DIR --tv DIR --states FILE --out DIR
                                [--aspect 16x9|9x16] [--still 2.0 9.0 ...] [--samples 64] [--pct 100] [--from 1 --to 750]
--tex: tex_hdr.py's folder (the board's files and the modules'); --tv: any folder with a tv.json ({}); --states: the
film's states.json (rects of the tapped buttons, .vidwork/hdrfilm/rects.mjs). Stills go to out/still-<film>-<aspect>-<t>.png,
frames to out/<film>-<aspect>/#####.png (frames on disk are skipped, so a dead run just restarts).
"""
import sys, os, argparse, math

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig_ir as R

_argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
_ap = argparse.ArgumentParser()
_ap.add_argument("--film", choices=("rfid", "nrf"), required=True)
_ap.add_argument("--save", default="")
_ap.add_argument("--debugtop", action="store_true", help="checks only: the camera straight down on the board")
_known, _rest = _ap.parse_known_args(_argv)
FILM = _known.film
# scene_ir.py's own camera keys are not used here (and its IR shots read taps this film has not): a placeholder
R.shots = lambda *a, **k: [(0.0, (0, -1, 1), (0, 0, 1), 5.6, 50.0, (0, 0, 1), (0, 0, 1)), (1.0, (0, -1, 1), (0, 0, 1), 5.6, 50.0, (0, 0, 1), (0, 0, 1))]
_src = open(os.path.join(HERE, "scene_ir.py")).read()
_cut = "\nos.makedirs(A.out, exist_ok=True)\n"
if _cut not in _src:
    raise SystemExit("scene_ir.py changed: its render section marker is gone")
sys.argv = [sys.argv[0], "--"] + _rest + ["--config", f"hdr_{FILM}.json"]
__file__ = os.path.join(HERE, "scene_ir.py")
exec(compile(_src.split(_cut)[0], os.path.join(HERE, "scene_ir.py"), "exec"))
__file__ = os.path.join(HERE, "scene_hdr.py")
BEATS = CFG["beats"]
exec(compile(open(os.path.join(HERE, "hdr_modules.py")).read(), os.path.join(HERE, "hdr_modules.py"), "exec"))

# ---------------------------------------------------------------- the clear case: a thin clear film, not a refracting block
cb = bsdf(case_m)
cb.inputs["Transmission Weight"].default_value = 0.0
cb.inputs["Alpha"].default_value = 0.16
cb.inputs["Roughness"].default_value = 0.04
cb.inputs["Coat Weight"].default_value = 0.6
cb.inputs["Coat Roughness"].default_value = 0.02
cb.inputs["Base Color"].default_value = (0.92, 0.95, 1.0, 1)

# ---------------------------------------------------------------- lights on the board and the module (phone frame)
MODC_PH = R.board_point(tuple(MOD_C))
CN1T_PH = R.board_point((CN1["x"], CN1["y"], CN1_H))


def ph_area(name, loc, aim, size, power, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "DISK"
    ld.size = size
    ld.energy = power
    ld.color = color
    ob = link(bpy.data.objects.new(name, ld), phone)
    ob.location = loc
    ob.rotation_euler = (V(aim) - V(loc)).to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
    return ob


key_l = ph_area("mod_key", (0.07, 0.08, 0.20), MODC_PH, 0.12, 0.30, (1.0, 0.93, 0.85))
fill_l = ph_area("mod_fill", (-0.14, -0.02, 0.16), MODC_PH, 0.16, 0.12, (0.80, 0.88, 1.0))
rim_l = ph_area("mod_rim", (0.02, -0.16, 0.10), CN1T_PH, 0.08, 0.10, (0.85, 0.90, 1.0))
side_l = ph_area("mod_side", (-0.12, -0.072, 0.03), CN1T_PH, 0.05, 0.05, (1.0, 0.95, 0.9))     # into the gap under the module
# these lights reach only the board, the module and the card (light linking): on the hand they burnt its skin white
_lit = bpy.data.collections.new("hdr_lit")


def _tree(o):
    yield o
    for c in o.children:
        yield from _tree(c)


for _root in (board, card_root):
    for _o in _tree(_root):
        if _o.type == "MESH" and _o.name not in _lit.objects:
            _lit.objects.link(_o)
for _l in (key_l, fill_l, rim_l, side_l):
    _l.light_linking.receiver_collection = _lit

# ---------------------------------------------------------------- camera shots (phone frame -> world)
def norm3(a):
    l = math.sqrt(sum(c * c for c in a))
    return tuple(c / l for c in a)


def hdr_shots(aspect):
    tall = aspect == "9x16"
    P_ = PF.p
    up = norm3(R.lerp((0.0, 0.0, 1.0), PF.d((0.0, 1.0, 0.0)), R.UP_PHONE))
    dt = 1.0 / FPS

    def cam(aim, dist, az, el, side=0.0):
        az, el = math.radians(az), math.radians(el)
        return (aim[0] + side - dist * math.sin(az) * math.cos(el), aim[1] - dist * math.sin(el), aim[2] + dist * math.cos(az) * math.cos(el))

    def ph(c, aim, fst, lens, focus=None):
        return (P_(c), P_(aim), fst, lens, P_(focus if focus else aim), up)

    mc, ct = MODC_PH, CN1T_PH
    # A: the phone's lower half, the board under it, the module coming in from the right and pressed onto CN1
    aA = R.lerp((0.0, -0.062, 0.004), mc, 0.5)
    dA = (0.37, 0.33) if tall else (0.36, 0.33)
    A0 = ph(cam(aA, dA[0], 20, -26, 0.004), aA, 6.3, 50.0)
    A1 = ph(cam(aA, dA[1], 16, -26), aA, 6.3, 50.0)
    if FILM == "rfid":    # the RC522 hangs 57 mm below the board: aim lower, pull back, so it stays in frame
        aA = R.lerp((0.0, -0.062, 0.004), mc, 0.8)
        dA = (0.44, 0.40) if tall else (0.42, 0.38)
        A0 = ph(cam(aA, dA[0], 20, -24, 0.004), aA, 6.3, 50.0)
        A1 = ph(cam(aA, dA[1], 16, -24), aA, 6.3, 50.0)
    # B: close and low on the module seated on CN1 from the left: the pins in the sockets, the board through its case
    aB = R.board_point((CN1["x"], CN1["y"] - 0.004, (CN1_H + SEAT_Z) / 2))
    aB = R.lerp(aB, mc, 0.2)
    dB = (0.21, 0.20) if tall else (0.17, 0.16)
    B0 = ph(cam(aB, dB[0], 32, -10), aB, 13.0, 70.0)
    B1 = ph(cam(aB, dB[1], 18, -13), aB, 13.0, 70.0)
    if FILM == "rfid":    # the RC522 in U4: from the right and below, its component side, the pins in the side sockets
        aB = R.lerp(R.board_point((U4_FACE - 0.003, U4["y"], -0.004)), mc, 0.3)
        dB = (0.24, 0.23) if tall else (0.20, 0.19)
        B0 = ph(cam(aB, dB[0], -38, 16), aB, 11.0, 70.0)
        B1 = ph(cam(aB, dB[1], -26, 12), aB, 11.0, 70.0)
    # S: the screen, readable (the thumb's tap), from high enough that a card held over the module stays below it
    aS = (-0.020 if (tall and FILM == "rfid") else 0.006 if tall else 0.0, -0.014, 0.004)     # rfid: room for the card on the left
    dS = ((0.43, 0.41) if FILM == "rfid" else (0.37, 0.35)) if tall else (0.48, 0.46)
    S0 = ph(cam(aS, dS[0], 15, -24, -0.004), aS, 5.6, 50.0)
    S1 = ph(cam(aS, dS[1], 12, -22), aS, 5.6, 50.0)
    if FILM == "rfid" and not tall:    # the RC522 and the card below the phone stay in the frame
        aS = (0.0, -0.041, 0.004)     # r6: lower and further back, the card's lower corner was cut at 13 s
        S0 = ph(cam(aS, 0.63, 15, -24, -0.004), aS, 5.6, 50.0)
        S1 = ph(cam(aS, 0.61, 12, -22), aS, 5.6, 50.0)
    # C (RFID): the card comes over the antenna from the left; low from the front right: the card, the gap, the
    # module on CN1, the board in its case
    # (the RFID side board: the card is tapped over its coil, left of the board: seen from the front left, past the hand)
    # (the RC522 in U4: the card comes to its outer face from the left; seen from the left, the phone above)
    aC = R.lerp(R.board_point(tuple(CARD_HOVER)), mc, 0.4)
    aC = R.add(aC, (0.0, 0.012, 0.0))
    dC = 0.42 if tall else 0.36
    C0 = ph(cam(aC, dC, 62, -10), aC, 8.0, 55.0)
    C1 = ph(cam(aC, dC - 0.02, 52, -14), aC, 8.0, 55.0)
    # D (nRF): low from the front left, the module's antenna past the board's end, the scan on the screen beyond
    aD = R.add(mc, (0.0, 0.022, -0.004))
    D0 = ph(cam(aD, 0.27 if tall else 0.30, 44, -15), aD, 7.1, 55.0)
    D1 = ph(cam(aD, 0.25 if tall else 0.28, 32, -18), aD, 7.1, 55.0)
    # E: the end: pulled back, the whole thing in the hand, the room behind
    aE = R.lerp((0.0, -0.035, 0.004), mc, 0.75 if FILM == "rfid" else 0.45)
    dE = (0.46, 0.54) if tall else (0.54, 0.64)
    E0 = ph(cam(aE, dE[0], 24, -22), aE, 5.6, 45.0)
    E1 = ph(cam(aE, dE[1], 30, -21), aE, 5.6, 45.0)
    s = BEATS["shots"]
    seq = [(A0, A1), (B0, B1), (C0, C1) if FILM == "rfid" else (S0, S1), (S0, S1) if FILM == "rfid" else (D0, D1), (E0, E1)]
    keys = []
    for k, (a, b) in enumerate(seq):
        keys.append((s[k],) + a)
        keys.append(((s[k + 1] - dt) if k < len(seq) - 1 else s[k + 1],) + b)
    return keys


KEYS = hdr_shots(A.aspect)

# ---------------------------------------------------------------- the state at time t
for o in LEFT:
    o.hide_render = True
for o in PERSON:
    if o not in LEFT:
        o.hide_render = False
remote.matrix_world = REM_TABLE_M
IR_HALO.hide_render = True
REM_HALO.hide_render = True
ir_ld.energy = 0.0


def state_hdr(t, n):
    pm = handheld(t)
    loc, rot, _ = pm.decompose()
    phone.location, phone.rotation_quaternion = loc, rot
    rhf, _ = R.right_hand_frame(t, TAPS)
    rp = R.right_hand_pose(t, TAPS)
    famR, nR, _, _ = R.hand_elements(rhf, rp, "R")
    RH.set(famR, nR)
    RH.place_sleeve(rhf, rp["forearm"])
    ml, mq = module_pose(t)
    MOD_ROOT.location, MOD_ROOT.rotation_quaternion = ml, mq
    seated = t >= BEATS["press"][1]
    bsdf(MOD_LED).inputs["Emission Strength"].default_value = 4.0 if seated else 0.0
    cl, cq = card_pose(t)
    card_root.location, card_root.rotation_quaternion = cl, cq
    for o in card_root.children:
        o.hide_render = not card_shown(t)
    c, a, fst, lens, fp, upv = R.cam_at(KEYS, t)
    if _known.debugtop:        # checks only: straight down on the board (its USB end up), no depth of field
        bpy.context.view_layer.update()
        bm_ = board.matrix_world
        if FILM == "rfid":    # at U4's edge from under the board: the RC522's labels, U4 pin 1 (red mark) on the left
            c, a = bm_ @ V((0.020, -0.0253, -0.030)), bm_ @ V((-0.019, -0.0253, -0.004))
            upv = tuple((bm_.to_3x3() @ V((0.026, 0.0, 0.039))).normalized())
            for o_ in bpy.data.objects:
                if o_.type == "MESH" and (o_.name not in _lit.objects or "case" in o_.name.lower()):
                    o_.hide_render = True
            if "u4_pin1_mark" not in bpy.data.objects:
                q_ = u4_pin(1)
                box("u4_pin1_mark", (q_.x + 0.0006, q_.y, -0.0022), (0.0012, 0.0012, 0.0012),
                    mat("pin1_red", (0.9, 0.02, 0.02), rough=0.4, emit=(1.0, 0.05, 0.02), estr=3.0), board)
        else:                 # straight down on CN1 (USB end up); HDR_HIDEMOD=1: the module hidden, CN1 pin 1 marked red
            c, a = bm_ @ V((0.0, -0.030, 0.14)), bm_ @ V((0.0, -0.030, 0.0))
            upv = tuple((bm_.to_3x3() @ V((0, 1, 0))).normalized())
            if "cn1_pin1_mark" not in bpy.data.objects:
                px_, py_ = cn1_pin(1)
                box("cn1_pin1_mark", (CN1["x"] + px_, CN1["y"] + py_, CN1_H + 0.0003), (0.0016, 0.0016, 0.0004),
                    mat("pin1_red", (0.9, 0.02, 0.02), rough=0.4, emit=(1.0, 0.05, 0.02), estr=3.0), board)
            if os.environ.get("HDR_HIDEMOD"):
                for o_ in MOD_ROOT.children_recursive:
                    o_.hide_render = True
        lens, fp = 50.0, a
        fst = 64.0
    cam.location = c
    aim.location = a
    aim.rotation_quaternion = V(upv).to_track_quat("Z", "Y")
    cd.dof.aperture_fstop = fst
    cd.lens = lens
    cd.dof.focus_distance = (V(fp) - V(c)).length


def set_frame(n):
    scn.frame_set(n)
    set_screen(n)
    state_hdr(tof(n), n)
    bpy.context.view_layer.update()


os.makedirs(A.out, exist_ok=True)
if _known.save:
    set_frame(int(round((A.still[0] if A.still else 3.0) * FPS)) + 1)
    bpy.ops.wm.save_as_mainfile(filepath=_known.save)
if A.still:
    for s in A.still:
        n = int(round(s * FPS)) + 1
        set_frame(n)
        r.filepath = os.path.join(A.out, f"still-{FILM}-{A.aspect}-{s:05.2f}.png")
        bpy.ops.render.render(write_still=True)
        print("still", s, "->", r.filepath, flush=True)
else:
    import time
    f0, f1 = A.ffrom or 1, A.fto or NF
    d = os.path.join(A.out, f"{FILM}-{A.aspect}")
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
        print(f"frame {n} {FILM} {A.aspect} {(time.time() - t_start) / done:.1f} s/frame", flush=True)
    print("all frames", f0, f1, "done", flush=True)
