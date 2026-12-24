"""Pieces of a cabin: buttons, vents, knobs, seats, belts, pedals. Metres, x to the right, y forward, z up."""
import numpy as np
import shapely
from shapely.geometry import Polygon
from carkit import *
from carparts import _fine

# What a surface inside is made of. The numbers are the table in src/client/render/cockpit.ts.
CMATS = ('hard', 'pad', 'satin', 'gloss', 'leather', 'fabric', 'bolster', 'carpet', 'mat', 'liner', 'pillar', 'stitch', 'belt', 'rubber', 'chrome', 'gap', 'icon',
         'cluster', 'display', 'mirror', 'buckle', 'lamp', 'grille', 'paint', 'trim')
CM = {k: i for i, k in enumerate(CMATS)}
# Signs on buttons and lamps, eight in a row. The drawings are in src/client/render/cockpit.ts under the same names.
ICONS = ('hazard', 'defrost', 'rear', 'ac', 'recirc', 'fan', 'auto', 'volume', 'power', 'lights', 'start', 'P', 'R', 'N', 'D', '2H', '4H', '4L', 'brake', 'window', 'lock', 'unlock', 'horn', 'plus', 'minus', 'next', 'back', 'ok',
         'cruise', 'usb', 'lamp', 'seat', 'left', 'right', 'low', 'high', 'engine', 'battery', 'oil', 'belt', 'door', 'parking')

# Narrow gap between two parts of the dashboard, sewn edge of a cushion, plate that stands proud of a surface, free edge of a trim.
JOINT = ((.0042, 0, 0, 1.0), (.0026, .0003, 22, .97), (.0014, .0011, 56, .85), (.0008, .0024, 86, .45), (.0008, .011, 90, .05))
SEWN = ((.0100, 0, 0, 1.0), (.0062, .0007, 16, 1.0), (.0034, .0021, 36, .95), (.0014, .0043, 62, .7), (.0004, .0072, 84, .35))
PLATE = ((.0030, 0, 0, 1.0), (.0014, .0004, 32, 1.0), (.0003, .0016, 72, .95), (0, .0045, 90, .8), (0, .014, 90, .35))


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def frame(o, z, y=None):
    """Axes at a point: z outwards, y upwards, x to the right for somebody who looks at it."""
    z = unit(z)
    if y is None:
        y = (0, 0, 1) if abs(z[2]) < .8 else (0, 1, 0)
    x = unit(np.cross(y, z))
    m = np.eye(4)
    m[:3, :3] = np.stack([x, np.cross(z, x), z], 1)
    m[:3, 3] = o
    return m


def spot(fn, u, v, flip=True, up=0.0, y=None):
    """Axes at a place on a surface."""
    P, n, _ = lift(fn, np.array([[u, v]], float))
    n = -n[0] if flip else n[0]
    return frame(P[0] + n * up, n, y)


def flat(F, bend=None):
    """Plane of a frame as a surface to draw on. bend: height over the plane."""
    def fn(q):
        return move(np.column_stack([q, np.zeros(len(q)) if bend is None else bend(q[:, 0], q[:, 1])]), F)
    return fn


def rect(w, h, r=0.0, x=0.0, y=0.0, seg=.006):
    return ring([(x - w / 2, y - h / 2, r), (x + w / 2, y - h / 2, r), (x + w / 2, y + h / 2, r), (x - w / 2, y + h / 2, r)], seg)


def egg(a, b, e, n=72, x=0.0, y=0.0):
    """Rounded rectangle without corners."""
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(w), np.sin(w)
    k = (np.abs(c) ** e + np.abs(s) ** e) ** (-1 / e)
    return np.stack([x + a * c * k, y + b * s * k], 1)


def facing(P, T, to, inwards=False):
    """Turns every face towards a point, or all of a shape by the larger share."""
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    s = (f * (np.asarray(to, float) - P[T].mean(1))).sum()
    return T[:, ::-1] if s < 0 else T


def tunnel(m, F, outline, depth, mat='hard', taper=.0, floor='gap', mirror=False, lods=(0, 1), start=-.0026):
    """Hole into the depth of a frame with walls and a floor. start: where the walls begin, below the sheet so that nobody sees them from outside."""
    r = np.asarray(outline, float)
    c = r.mean(0)
    rows = [np.column_stack([c + (r - c) * (1 - taper * t), np.full(len(r), start - (depth + start) * t)]) for t in (0, .12, .5, 1)]
    P, T = loft(rows, True, (False, False))
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    a = P[T].mean(1)
    out = (f[:, :2] * (a[:, :2] - c)).sum() > 0
    solid(m, move(P, F), T[:, ::-1] if out else T, mat, 'body', lods, 40, mirror)
    # Flange behind the edge of the sheet around the hole, so that nothing shines through between the two.
    g = Polygon(r)
    panel(m, flat(F @ pose((0, 0, -.0068))), g.buffer(.013).difference(g.buffer(-.0002)), mat, (.05, .05), None, mirror=mirror, lods=lods, line=False)
    if floor:
        g = Polygon(rows[-1][:, :2])
        panel(m, flat(F @ pose((0, 0, -depth))), g, floor, (.05, .05), None, mirror=mirror, lods=lods, line=False)


def decal(m, F, w, h, uv, mat='icon', up=.0004, mirror=False, lods=(0,), group='body'):
    """Flat picture on a frame. uv: left, bottom, right, top."""
    P = np.array([(-w / 2, -h / 2, up), (w / 2, -h / 2, up), (w / 2, h / 2, up), (-w / 2, h / 2, up)])
    a, b, c, d = uv
    m.add(group, lods, move(P, F), np.tile(F[:3, 2], (4, 1)), [[0, 1, 2], [0, 2, 3]], mat, 1.0, np.array([(a, b), (c, b), (c, d), (a, d)]), mirror)


def icon(m, F, name, size, mirror=False, up=.0004):
    k = ICONS.index(name)
    u, v = k % 8 / 8, 1 - (k // 8 + 1) / 8
    e = .004
    decal(m, F, size, size, (u + e, v + e, u + .125 - e, v + .125 - e), up=up, mirror=mirror)


def button(m, F, w, h, d=.0035, mat='hard', sign=None, size=None, mirror=False, r=None, lods=(0,)):
    P, T = rbox((w, h, d * 2), min(w, h, d * 1.6) * .42 if r is None else r, 1)
    solid(m, P, T, mat, 'body', lods, 50, mirror, at=F)
    if sign:
        icon(m, F, sign, size or min(w, h) * .74, mirror, up=d + .0004)


def knob(m, F, r, h, mat='hard', ribs=30, cap='gloss', skirt='satin', mirror=False, sign=None):
    """Turning knob with ribs."""
    n = ribs * 2
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(w), np.sin(w)
    rows = []
    for z, q, k in ((-.004, r * 1.02, 0), (h * .14, r * 1.02, 1), (h * .84, r * .95, 1), (h * .95, r * .89, 0), (h * .97, r * .80, 0)):
        t = q * (1 + k * .018 * np.cos(ribs * w))
        rows.append(np.column_stack([t * c, t * s, np.full(n, z)]))
    P, T = loft(rows, True, (False, False))
    solid(m, P, outside(P, T), mat, 'body', (0,), 38, mirror, at=F)
    panel(m, flat(F @ pose((0, 0, h * .97))), Polygon(circle(0, 0, r * .80, 28)), cap, (.03, .03), None, mirror=mirror, lods=(0,), line=False)
    if skirt:
        P, T = lathe([(-.002, r * 1.10), (.0014, r * 1.19), (.0022, r * 1.15), (.0010, r * 1.02)], 40, 'z')
        solid(m, P, facing(P, T, (0, 0, 1)), skirt, 'body', (0,), 40, mirror, at=F)
    P, T = lathe([(0, r * 1.05), (h * .97, r * .8), (h * .97, .0001)], 14, 'z')
    solid(m, P, facing(P, T, (0, 0, 1)), mat, 'body', (1,), 40, mirror, at=F)
    if sign:
        icon(m, F, sign, r * 1.05, mirror, up=h * .97 + .0004)


def vent(m, F, w, h, r=.012, slats=4, mirror=False, frame_mat='satin', lean=14):
    """Air vent: frame, throat, slats that lie across and a tab to turn them."""
    o = rect(w, h, r)
    g = Polygon(o)
    panel(m, flat(F), g.difference(g.buffer(-.0038)), frame_mat, (.05, .03), ((.0012, 0, 0, 1.0), (.0004, .0004, 40, 1.0), (0, .0016, 88, .8), (0, .010, 90, .5)), mirror=mirror, drop=-.0026, line=False, lods=(0, 1))
    tunnel(m, F, rect(w - .0076, h - .0076, r - .0035), .045, 'hard', .10, mirror=mirror, start=-.0075)
    n = slats
    for i in range(n):
        y = (i + .5) / n * (h - .008) - (h - .008) / 2
        prof = np.array([(.0085, .0), (.0070, .0011), (-.0060, .0008), (-.0085, 0), (-.0060, -.0008), (.0070, -.0011)])
        a = np.radians(lean)
        p = np.stack([prof[:, 0] * np.cos(a) - prof[:, 1] * np.sin(a), prof[:, 0] * np.sin(a) + prof[:, 1] * np.cos(a)], 1)
        x = np.linspace(-.5, .5, 5) * (w - .009)
        rows = np.stack([np.column_stack([np.full(6, q), y + p[:, 1] - .0012 * (2 * q / w) ** 2, p[:, 0] - .0085]) for q in x])
        P, T = loft(rows)
        solid(m, P, outside(P, T), 'hard', 'body', (0, 1), 50, mirror, at=F)
    for x in np.linspace(-.5, .5, 7)[1:-1] * w:
        box(m, (.0012, h - .010, .012), .0004, 'hard', F @ pose((x, 0, -.024)), (0,), mirror, k=1)
    box(m, (.011, .0085, .010), .0025, frame_mat, F @ pose((w * .0, 0, -.0005)), (0,), mirror, k=2)


def stitch(m, fn, line, flip=True, up=.0007, width=.0034, mirror=True, lods=(0,), pitch=None):
    """Seam: a narrow ribbon, the threads are drawn by the shader along its length."""
    l = np.asarray(line, float)
    P = fn(l)
    d = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
    k = max(3, int(d[-1] / .014) + 1)
    s = np.linspace(0, d[-1], k)
    l = np.stack([np.interp(s, d, l[:, i]) for i in (0, 1)], 1)
    P, n, _ = lift(fn, l)
    n = -n if flip else n
    t = np.gradient(P, axis=0)
    a = np.cross(t, n)
    a /= np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)
    A, B = P + n * up + a * width / 2, P + n * up - a * width / 2
    i = np.arange(k - 1)
    V, N = np.concatenate([A, B]), np.concatenate([n, n])
    T = np.concatenate([np.stack([i, i + 1, i + 1 + k], 1), np.stack([i, i + 1 + k, i + k], 1)])
    f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    bad = (f * N[T[:, 0]]).sum(1) < 0
    T[bad] = T[bad][:, ::-1]
    # Four metres are the largest detail coordinate, long seams start again.
    uv = np.concatenate([np.stack([s, np.ones(k)], 1), np.stack([s, -np.ones(k)], 1)])
    m.add('body', lods, V, N, T, 'stitch', 1.0, uv, mirror)


def wrap(v, half, r, lean=0.0):
    """Place across a body with a flat top of the width 2 half and edges rounded with r: sideways and down."""
    a, s = np.abs(v), np.sign(v)
    k = np.clip((a - half) / r, 0, np.pi / 2)
    rest = np.clip(a - half - r * np.pi / 2, 0, None)
    return s * (np.minimum(a, half) + r * np.sin(k) + rest * lean), r * (1 - np.cos(k)) + rest


def tapered(path, radii, n=12):
    """Round rod with changing thickness and closed ends."""
    p, r = np.asarray(path, float), np.asarray(radii, float)
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    return sweep(p, np.stack([np.cos(t), np.sin(t)], 1), up=(0, 0, 1) if np.ptp(p[:, 2]) < .7 * np.linalg.norm(np.ptp(p, axis=0)) else (0, 1, 0), scale=r)


# ---------------------------------------------------------------- seats
def seat(m, at, w=.52, lean=19.0, high=.62, long=.50, mirror=True, lods=(0, 1), head=True, base=True, step=.026):
    """Upholstered seat. at: middle of the line where cushion and back meet. Middle parts of woven cloth with sewn channels, firm sides, sewn edges."""
    x, y, z = at
    h, r = w / 2 - .045, .045
    ins = w * .29
    edge = h + r * np.pi / 2 + .085
    # Cushion: v runs forwards and over the front edge.
    C = pose(at, rx=7)
    rows = np.arange(.075, long - .09, .066)

    def channels(v, on, rows=rows):
        return -.0050 * sum(np.exp(-((v - c) / .0052) ** 2) for c in rows) * on

    def cushion(q):
        u, v = q[:, 0], q[:, 1]
        sx, dx = wrap(u, h, r, .06)
        sy, dy = wrap(np.maximum(v, 0), long - .055, .055, -.10)
        sy = np.where(v < 0, v, sy)
        t = np.abs(sx) / (w / 2)
        k = .036 * smooth(.50, .84, t) * (1 - .45 * smooth(.30, .50, v)) - .012 * (1 - np.clip(t / .55, 0, 1) ** 2)
        return move(np.column_stack([sx, sy, k - dx - dy + channels(v, smooth(ins, ins - .012, np.abs(u)))]), C)
    vf = long + .055 * (np.pi / 2 - 1) + .075
    line = lambda c: [np.array([(-ins, c + e), (0, c + e), (ins, c + e)]) for e in (-.013, -.0055, 0, .0055, .013)]
    ribs = [np.stack([np.linspace(-ins, ins, 9), np.full(9, q)], 1) for c in rows for q in (c - .013, c - .0055, c, c + .0055, c + .013)]
    st = (step * 1.5, step)
    sew = dict(mirror=mirror, lods=lods, line=False)
    panel(m, cushion, Polygon([(-ins, -.05), (ins, -.05), (ins, long - .055), (-ins, long - .055)]), 'fabric', st, SEWN, feats=ribs, **sew)
    panel(m, cushion, Polygon([(-ins, long - .055), (ins, long - .055), (ins, vf), (-ins, vf)]), 'bolster', (step, step * .8), SEWN, **sew)
    for s in (-1, 1):
        q = np.array([(ins, -.05), (edge, -.05), (edge, vf), (ins, vf)]) * [s, 1]
        panel(m, cushion, Polygon(q), 'bolster', (step * .8, step * 1.4), SEWN, **sew)
        stitch(m, cushion, [(s * (ins + .013), a) for a in np.linspace(-.04, vf - .02, 24)], False, mirror=mirror)
    # Back: v runs up and over the top.
    a = np.radians(lean)
    B = frame(np.array([x, y, z]) + [0, .012, .010], (0, np.cos(a), np.sin(a)), (0, -np.sin(a), np.cos(a)))
    rows2 = np.arange(.115, high * .70, .066)

    def back(q):
        u, v = q[:, 0], q[:, 1]
        k = 1 - .20 * smooth(high * .52, high * .98, v)
        sx, dx = wrap(u, h, r, .04)
        sy, dy = wrap(np.maximum(v, 0), high - .05, .05, 0)
        sy = np.where(v < 0, v, sy)
        t = np.abs(sx) / (w / 2)
        f = .050 * smooth(.50, .82, t) * (1 - .72 * smooth(high * .50, high * .85, v)) * smooth(-.02, .10, v) - .010 * (1 - np.clip(t / .55, 0, 1) ** 2) + .014 * np.exp(-((v - .19) / .10) ** 2) * (1 - t)
        return move(np.column_stack([sx * k, sy, f - dx - dy + channels(v, smooth(ins, ins - .012, np.abs(u)), rows2)]), B)
    vt = high + .05 * (np.pi / 2 - 1) + .055
    mid = high * .72
    ribs = [np.stack([np.linspace(-ins, ins, 9), np.full(9, q)], 1) for c in rows2 for q in (c - .013, c - .0055, c, c + .0055, c + .013)]
    panel(m, back, Polygon([(-ins, .0), (ins, .0), (ins, mid), (-ins, mid)]), 'fabric', st, SEWN, feats=ribs, **sew)
    panel(m, back, Polygon([(-ins, mid), (ins, mid), (ins, vt), (-ins, vt)]), 'bolster', (step, step), SEWN, **sew)
    for s in (-1, 1):
        q = np.array([(ins, 0), (edge, 0), (edge, vt), (ins, vt)]) * [s, 1]
        panel(m, back, Polygon(q), 'bolster', (step * .8, step * 1.4), SEWN, **sew)
        stitch(m, back, [(s * (ins + .013), c) for c in np.linspace(.03, vt - .03, 26)], False, mirror=mirror)
    # Shell behind the back.
    q = rect(w * .93, high - .03, .07, 0, high / 2 + .005)
    k = lambda c, d: np.column_stack([np.asarray(c)[:, 0] * (1 - .17 * smooth(high * .52, high * .98, np.asarray(c)[:, 1])), np.asarray(c)[:, 1], np.full(len(c), d)])
    P, T = loft([k(q, -.055), k(q * [1.0, 1], -.085), k((q - [0, high / 2]) * [.965, .98] + [0, high / 2], -.108), k((q - [0, high / 2]) * [.84, .90] + [0, high / 2], -.121)], True, (True, True))
    solid(m, P, outside(P, T), 'hard', 'body', lods, 50, mirror, at=B)
    if head:
        def pillow(P):
            P = P.copy()
            t = np.abs(P[:, 0]) / .135
            P[:, 2] += (.014 * smooth(.45, .95, t) - .006 * (1 - np.clip(t, 0, 1) ** 2)) * (P[:, 2] > 0)
            P[:, 0] *= 1 - .10 * np.clip(-P[:, 1] / .095, 0, 1)
            return P
        H = B @ pose((0, high + .125, -.052), rx=5)
        for l in lods:
            P, T = _fine((.268, .176, .098), .040, pillow, 6) if l == 0 else rbox((.268, .176, .098), .040, 1, pillow)
            solid(m, P, T, 'bolster', 'body', (l,), 62, mirror, at=H)
        for s in (-.072, .072):
            solid(m, *tube([(s, high - .015, -.052), (s, high + .055, -.052)], .0062, 10), 'chrome', 'body', (0,), 60, mirror, at=B)
            box(m, (.026, .012, .024), .005, 'hard', B @ pose((s, high + .004, -.050)), (0,), mirror, k=2)
    if base:
        box(m, (w * .84, long * .74, .10), .02, 'hard', pose((x, y + long * .46, z - .105)), lods, mirror, k=1)
        for s in (-1, 1):
            # Cover of the hinge with the buttons, and the rails.
            box(m, (.030, .40, .105), .014, 'hard', pose((x + s * (w / 2 + .010), y + .16, z - .070), rx=5), lods, mirror, k=3)
            box(m, (.040, .50, .030), .006, 'satin', pose((x + s * .19, y + .20, z - .325)), (0,), mirror, k=1)
            box(m, (.032, .06, .14), .006, 'gap', pose((x + s * .19, y + .38, z - .245)), (0,), mirror, k=1)
            box(m, (.032, .06, .14), .006, 'gap', pose((x + s * .19, y + .03, z - .245)), (0,), mirror, k=1)


def ribbon(m, path, normal, w=.047, mat='belt', mirror=True, lods=(0, 1), t=.0016):
    """Belt along a path. normal: direction that its broad side faces, one for all or one per point."""
    p = np.asarray(path, float)
    n = np.broadcast_to(np.asarray(normal, float), p.shape)
    P, T = sweep(p, [(-w / 2, -t / 2), (w / 2, -t / 2), (w / 2, t / 2), (-w / 2, t / 2)], up=n)
    solid(m, P, T, mat, 'body', lods, 40, mirror)
