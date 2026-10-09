import json, math, re, sys

src, out_svg = sys.argv[1], sys.argv[2]
d = json.load(open(src))

MASK = "#0e0f10"
COPPER = "#1b1d1f"
PAD = "#c9a55c"
SILK = "#e9e6df"
HOLE = "#000000"

def pts(s):
    v = [float(x) for x in s.replace(",", " ").split()]
    return list(zip(v[::2], v[1::2]))

# --- board outline: chain layer-10 tracks and arcs into one closed path
segs = []
for s in d["shape"]:
    f = s.split("~")
    if f[0] == "TRACK" and f[2] == "10":
        p = pts(f[4])
        for a, b in zip(p, p[1:]):
            segs.append((a, b, None))
    elif f[0] == "ARC" and f[2] == "10":
        m = re.findall(r"[-\d.]+", f[4])
        x0, y0, rx, ry, rot, large, sweep, x1, y1 = map(float, m[:9])
        segs.append(((x0, y0), (x1, y1), (rx, int(large), int(sweep))))

def close(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3

path_pts = []
cur = segs.pop(0)
d_path = f"M {cur[0][0]} {cur[0][1]} "
def emit(a, b, arc):
    if arc is None:
        return f"L {b[0]} {b[1]} "
    r, large, sweep = arc
    return f"A {r} {r} 0 {large} {sweep} {b[0]} {b[1]} "
d_path += emit(*cur)
end = cur[1]
start = cur[0]
while segs:
    best = None
    for i, (a, b, arc) in enumerate(segs):
        for flip, p in ((False, a), (True, b)):
            dist = math.hypot(p[0] - end[0], p[1] - end[1])
            if best is None or dist < best[0]:
                best = (dist, i, flip)
    dist, i, flip = best
    if dist > 1.0:
        raise SystemExit(f"outline does not close at {end}")
    a, b, arc = segs.pop(i)
    if flip:
        a, b = b, a
        arc = None if arc is None else (arc[0], arc[1], 1 - arc[2])
    d_path += emit(a, b, arc); end = b
d_path += "Z"

xs = []; ys = []
for s in d["shape"]:
    f = s.split("~")
    if f[0] == "TRACK" and f[2] == "10":
        for x, y in pts(f[4]): xs.append(x); ys.append(y)
pad_m = 12
minx, maxx, miny, maxy = min(xs) - pad_m, max(xs) + pad_m, min(ys) - pad_m, max(ys) + pad_m

body = []
def poly(p, fill):
    body.append(f'<polygon points="{" ".join(f"{x},{y}" for x, y in p)}" fill="{fill}"/>')

# copper under mask, top layer
for s in d["shape"]:
    f = s.split("~")
    if f[0] == "TRACK" and f[2] == "1":
        p = pts(f[4])
        body.append(f'<polyline points="{" ".join(f"{x},{y}" for x, y in p)}" fill="none" stroke="{COPPER}" stroke-width="{f[1]}" stroke-linecap="round" stroke-linejoin="round"/>')
    elif f[0] == "VIA":
        x, y, dia = float(f[1]), float(f[2]), float(f[3])
        body.append(f'<circle cx="{x}" cy="{y}" r="{dia/2}" fill="{COPPER}"/>')

holes = []
silk = []
for s in d["shape"]:
    f = s.split("~")
    if f[0] == "VIA":
        holes.append((float(f[1]), float(f[2]), float(f[5]) if len(f) > 5 and f[5] else 0.6))
    elif f[0] == "HOLE":
        holes.append((float(f[1]), float(f[2]), float(f[3])))
    if f[0] != "LIB":
        continue
    for p in s.split("#@$")[1:]:
        t = p.split("~")
        k = t[0]
        if k == "PAD":
            shape, x, y, w, h, layer = t[1], float(t[2]), float(t[3]), float(t[4]), float(t[5]), t[6]
            if layer not in ("1", "11"):
                continue
            if shape in ("RECT", "POLYGON") and t[10].strip():
                poly(pts(t[10]), PAD)
            elif shape == "OVAL" and t[10].strip():
                (ax, ay), (bx, by) = pts(t[10])[:2]
                body.append(f'<line x1="{ax}" y1="{ay}" x2="{bx}" y2="{by}" stroke="{PAD}" stroke-width="{min(w, h)}" stroke-linecap="round"/>')
            else:
                body.append(f'<circle cx="{x}" cy="{y}" r="{max(w, h)/2}" fill="{PAD}"/>')
            if layer == "11" and t[9] and float(t[9]) > 0:
                holes.append((x, y, float(t[9])))
        elif k == "HOLE":
            holes.append((float(t[1]), float(t[2]), float(t[3])))
        elif k == "TRACK" and t[2] == "3":
            p2 = pts(t[4])
            silk.append(f'<polyline points="{" ".join(f"{x},{y}" for x, y in p2)}" fill="none" stroke="{SILK}" stroke-width="{t[1]}" stroke-linecap="round"/>')
        elif k == "ARC" and t[2] == "3":
            silk.append(f'<path d="{t[4]}" fill="none" stroke="{SILK}" stroke-width="{t[1]}" stroke-linecap="round"/>')
        elif k == "CIRCLE" and t[5] == "3":
            silk.append(f'<circle cx="{t[1]}" cy="{t[2]}" r="{t[3]}" fill="none" stroke="{SILK}" stroke-width="{t[4]}"/>')
        elif k == "TEXT" and t[7] == "3" and t[1] != "N" and t[1] != "P":
            silk.append(f'<path d="{t[11]}" fill="none" stroke="{SILK}" stroke-width="{t[4]}" stroke-linecap="round"/>')

for s in d["shape"]:
    f = s.split("~")
    if f[0] == "TRACK" and f[2] == "3":
        silk.append(f'<polyline points="{" ".join(f"{x},{y}" for x, y in pts(f[4]))}" fill="none" stroke="{SILK}" stroke-width="{f[1]}" stroke-linecap="round"/>')
    elif f[0] == "SVGNODE":
        node = json.loads(f[1])
        if node.get("layerid") == "3":
            silk.append(f'<path d="{node["attrs"]["d"]}" fill="{SILK}"/>')

hole_svg = [f'<circle cx="{x}" cy="{y}" r="{r}" fill="{HOLE}"/>' for x, y, r in holes]

w, h = maxx - minx, maxy - miny
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{minx} {miny} {w} {h}" width="{w*8:.0f}" height="{h*8:.0f}">
<defs>
  <clipPath id="board"><path d="{d_path}"/></clipPath>
  <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.06"/>
    <stop offset="0.5" stop-color="#ffffff" stop-opacity="0"/>
    <stop offset="1" stop-color="#000000" stop-opacity="0.25"/>
  </linearGradient>
</defs>
<rect x="{minx}" y="{miny}" width="{w}" height="{h}" fill="#000"/>
<path d="{d_path}" fill="none" stroke="#3a3122" stroke-width="1.6"/>
<g clip-path="url(#board)">
  <path d="{d_path}" fill="{MASK}"/>
  {''.join(body)}
  {''.join(silk)}
  {''.join(hole_svg)}
  <path d="{d_path}" fill="url(#sheen)"/>
</g>
</svg>'''
open(out_svg, "w").write(svg)
print("outline ok", f"{w:.1f}x{h:.1f}", "holes", len(holes), "silk", len(silk))
