"""Parts that every vehicle has: wheels, lamps, mirrors, handles, seats, wipers and the frame below. See carkit.py for the axes."""
import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union
from carkit import *


# ---------------------------------------------------------------- wheels, outer side towards +x, middle at the origin
def tyre(m, R, w, rim, pitch=38, rugged=True):
    """Tyre with real grooves, blocks on the shoulders and ribs on the wall. u of the detail picture runs around, v from the bead to the tread."""
    h = w / 2
    s = R - rim
    # Half profile from the bead to the middle of the tread: place across, radius.
    side = [(h * .74, rim + .002), (h * .86, rim + .012), (h * .955, rim + s * .20), (h * 1.0, rim + s * .42), (h * .995, rim + s * .60), (h * .955, rim + s * .76)]
    top = R - .0105
    # Sides
    for sg in (1, -1):
        n = 60 if sg > 0 else 32
        pr = [(sg * a, b) for a, b in side] + [(sg * h * .90, R - s * .105)]
        P, T = lathe(pr, n)
        a = np.arctan2(P[:, 2], P[:, 1])
        r = np.hypot(P[:, 1], P[:, 2])
        solid_uv(m, P, T if sg < 0 else T[:, ::-1], 'tyre', 'wheel', (0,), 60)
        solid_uv(m, *_flip(lathe([(sg * h * .8, rim), (sg * h, rim + s * .45), (sg * h * .9, R - s * .1)], 28), sg > 0), 'tyre', 'wheel', (1,), 60)
    # Ground of the grooves, then ribs and blocks standing on it.
    g = [(-h * .90, R - s * .105), (-h * .84, top - .001), (-h * .42, top), (0, top + .0012), (h * .42, top), (h * .84, top - .001), (h * .90, R - s * .105)]
    solid_uv(m, *lathe(g, 48), 'tyre', 'wheel', (0,), 60, .35)
    crown = lambda x: R - .0045 * (np.abs(x) / h) ** 2.2 - .02 * np.clip(np.abs(x) / h - .80, 0, 1) ** 1.5
    lug = []
    for i in range(pitch):
        t0 = 2 * np.pi * i / pitch
        dt = 2 * np.pi / pitch
        for sg in (1, -1):
            sh = .5 * dt if sg < 0 else 0
            # Shoulder block that reaches down the wall.
            k = .70 if i % 2 else .66
            lug.append(([(.62, 0), (.62, k), (.965 if rugged else .92, k - .05), (.965 if rugged else .92, .05)], sg, t0 + sh, dt))
            # Two rows further in, slanted against each other.
            lug.append(([(.24, .12), (.23, .84), (.55, .72), (.56, .0)], sg, t0 + sh + .15 * dt, dt))
        lug.append(([(-.17, .10), (-.16, .88), (.16, .78), (.17, .0)], 1, t0, dt))
    V, TT, U = [], [], []
    for q, sg, t0, dt in lug:
        c = np.array(q, float)
        x = c[:, 0] * h * sg
        t = t0 + c[:, 1] * dt
        rr = crown(x)
        rr = np.where(np.abs(c[:, 0]) > .9, R - s * (.17 if rugged else .10), rr)
        lo = np.where(np.abs(c[:, 0]) > .9, rr - .001, top - .002)
        top_ = np.stack([x, rr * np.cos(t), rr * np.sin(t)], 1)
        x2 = x * np.where(np.abs(c[:, 0]) > .9, .955, 1)
        bot = np.stack([x2, lo * np.cos(t), lo * np.sin(t)], 1)
        # The shoulder needs one more row, where the block bends down.
        o = sum(len(v) for v in V)
        if abs(q[2][0]) > .9:
            xm = .86 * h * sg
            rm = crown(np.array([xm]))[0]
            mid = np.stack([np.full(2, xm), rm * np.cos(t[[1, 0]]), rm * np.sin(t[[1, 0]])], 1)
            midb = np.stack([np.full(2, xm), top * .995 * np.cos(t[[1, 0]]), top * .995 * np.sin(t[[1, 0]])], 1)
            v = np.concatenate([top_, mid, bot, midb])
            f = [(0, 1, 4, 5), (5, 4, 2, 3), (0, 5, 11, 6), (5, 3, 9, 11), (1, 7, 10, 4), (4, 10, 8, 2), (0, 6, 7, 1), (2, 8, 9, 3)]
        else:
            v = np.concatenate([top_, bot])
            f = [(0, 1, 2, 3), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        t3 = np.array([[a, b, c_] for a, b, c_, d in f] + [[a, c_, d] for a, b, c_, d in f])
        cc = v.mean(0)
        axis = np.array([0, np.cos(t.mean()), np.sin(t.mean())])
        fn = np.cross(v[t3[:, 1]] - v[t3[:, 0]], v[t3[:, 2]] - v[t3[:, 0]])
        inside = cc - axis * .02
        bad = ((v[t3].mean(1) - inside) * fn).sum(1) < 0
        t3[bad] = t3[bad][:, ::-1]
        V.append(v)
        TT.append(t3 + o)
    solid(m, np.concatenate(V), np.concatenate(TT), 'tyre', 'wheel', (0,), 35)
    solid_uv(m, *lathe([(-h * .9, R - s * .1), (-h * .8, R - .006), (0, R - .001), (h * .8, R - .006), (h * .9, R - s * .1)], 28), 'tyre', 'wheel', (1,), 60)
    P, T = lathe([(-h * .9, rim), (-h, rim + s * .5), (-h * .85, R - .004), (h * .85, R - .004), (h, rim + s * .5), (h * .8, rim)], 16)
    solid(m, P, outside(P, T), 'tyre', 'wheel', (2,), 50)


def _flip(pt, on):
    P, T = pt
    return P, T[:, ::-1] if on else T


def solid_uv(m, P, T, mat, group, lods, angle=40, occ=1.0):
    """Turned part. Faces point away from the axis or, for sides, outwards."""
    T = np.asarray(T)
    c = P[T].mean(1)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    r = np.stack([np.sign(c[:, 0]) * .6 * (np.abs(c[:, 0]) > np.abs(P[:, 0]).max() * .3), c[:, 1], c[:, 2]], 1)
    if (f * r).sum() < 0:
        T = T[:, ::-1]
    solid(m, P, T, mat, group, lods, angle, occ=occ)


def rim_alloy(m, r, w, spokes=6, dish=.030, two=True):
    """Cast wheel: outer lip, spokes that sink towards the hub, nuts, disc brake behind."""
    x0 = w / 2 * .80
    # Depth of the face over the radius.
    f = curve([0, r * .16, r * .30, r * .62, r * .90, r * 1.02], [x0 - dish, x0 - dish, x0 - dish * .86, x0 - dish * .20, x0 - .004, x0 - .006])

    def face(q):
        d = np.hypot(q[:, 0], q[:, 1])
        return np.stack([f(d), q[:, 0], q[:, 1]], 1)
    disc = Polygon(circle(0, 0, r * .955, 72))
    holes = []
    for i in range(spokes):
        a = 360 / spokes * (i + .5)
        h = np.radians(360 / spokes)
        ca, sa = np.cos(np.radians(a)), np.sin(np.radians(a))
        R = np.array([[ca, -sa], [sa, ca]])
        ri, ro = r * .345, r * .87
        wi, wo = np.sin(h / 2) * ri - r * .060, np.sin(h / 2) * ro - r * .072
        holes.append(Polygon(ring([(ri, -wi, .012), (ro * .965, -wo, .024), (ro, 0, .3), (ro * .965, wo, .024), (ri, wi, .012)]) @ R.T))
        if two:
            # A narrow slot splits every spoke.
            b = np.radians(a + 180 / spokes)
            Q = np.array([[np.cos(b), -np.sin(b)], [np.sin(b), np.cos(b)]])
            holes.append(Polygon(ring([(r * .47, -.0045, .004), (r * .84, -.0135, .010), (r * .84, .0135, .010), (r * .47, .0045, .004)]) @ Q.T))
    bore = Polygon(circle(0, 0, r * .135, 24))
    q = disc.difference(unary_union(holes + [bore]))
    rimr = ((.0050, 0, 0, 1.0), (.0022, .0006, 30, 1.0), (.0004, .0024, 72, .95), (0, .0060, 90, .8), (.0010, .030, 90, .25))
    panel(m, face, q, 'alloy', (.045, .045), rimr, mirror=False, group='wheel', lods=(0,), line=False)
    panel(m, face, disc.difference(unary_union([h.simplify(.004) for h in holes])), 'alloy', (.09, .09), None, mirror=False, group='wheel', lods=(1,), line=False, coarse=((.09, .09), (.2, .2)))
    solid_uv(m, *lathe([(x0 - .004, r * .93), (x0 + .004, r * .965), (x0 + .006, r * 1.005), (x0 - .004, r * 1.03), (x0 - .016, r * 1.0)], 60), 'alloy', 'wheel', (0,), 50)
    P, T = lathe([(x0, r * .9), (x0 + .004, r * 1.0)], 28)
    solid_uv(m, P, _facing(P, T), 'alloy', 'wheel', (1,), 50)
    # Inside of the well, seen between the spokes.
    P, T = lathe([(x0 - .006, r * .955), (x0 - .03, r * .93), (-w * .30, r * .90)], 40)
    solid(m, P, _inward(P, T), 'steel', 'wheel', (0, 1), 60, occ=.45)
    hub_and_brake(m, r, x0 - dish)
    solid(m, *lathe([(x0 - dish - .004, .0001), (x0 - dish + .0015, r * .09), (x0 - dish + .001, r * .128), (x0 - dish - .006, r * .132)], 24)[0:2], 'gloss', 'wheel', (0,), 50)
    n = 6
    for i in range(n):
        a = 2 * np.pi * (i + .5) / n
        c = (0, np.cos(a) * r * .222, np.sin(a) * r * .222)
        P, T = lathe([(x0 - dish - .010, .0125), (x0 - dish - .002, .0125), (x0 - dish - .002, .0092), (x0 - dish + .010, .0088), (x0 - dish + .0135, .0055), (x0 - dish + .0135, .0001)], 6)
        solid(m, P + c, outside(P, T), 'steel', 'wheel', (0,), 30)
    P, T = lathe([(x0 - .012, .0001), (x0 - .012, r)], 16)
    solid_uv(m, P, _facing(P, T), 'alloy', 'wheel', (2,), 50)


def _inward(P, T):
    c = P[T].mean(1)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    return T[:, ::-1] if (f[:, 1:] * c[:, 1:]).sum() > 0 else T


def hub_and_brake(m, r, x):
    d = r * .72
    solid_uv(m, *lathe([(x - .052, .03), (x - .052, d), (x - .064, d), (x - .064, .03)], 40), 'disc', 'wheel', (0,), 30, .7)
    solid_uv(m, *lathe([(x - .03, r * .12), (x - .034, r * .36), (x - .052, r * .37)], 24), 'steel', 'wheel', (0,), 30, .6)
    P, T = rbox((.075, d * .52, d * .95), .014)
    P = P + [x - .058, 0, 0]
    y = P[:, 1] + d * .80 - (P[:, 2] / d) ** 2 * d * .30
    solid(m, np.stack([P[:, 0], y, P[:, 2]], 1), T, 'steel', 'wheel', (0,), 40, occ=.6)


def rim_steel(m, r, w, holes=10, cap=True):
    """Pressed steel wheel of a van: round holes, raised ring, plastic cap over the hub."""
    x0 = w / 2 * .74
    f = curve([0, r * .28, r * .40, r * .58, r * .72, r * .86, r * .98], [x0 - .012, x0 - .012, x0 - .020, x0 - .004, x0 - .010, x0 - .040, x0 - .050])

    def face(q):
        d = np.hypot(q[:, 0], q[:, 1])
        return np.stack([f(d), q[:, 0], q[:, 1]], 1)
    disc = Polygon(circle(0, 0, r * .95, 64))
    cut = [Polygon(ring([(r * .615, -.012, .010), (r * .615, .012, .010), (r * .79, .019, .016), (r * .79, -.019, .016)]) @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]])) for a in np.arange(holes) / holes * 2 * np.pi]
    q = disc.difference(unary_union(cut))
    rimr = ((.0040, 0, 0, 1.0), (.0014, .0006, 34, .95), (0, .0028, 80, .8), (0, .009, 90, .4))
    panel(m, face, q, 'steel', (.030, .030), rimr, mirror=False, group='wheel', lods=(0,), line=False)
    panel(m, face, disc.difference(unary_union([c.simplify(.005) for c in cut])), 'steel', (.07, .07), None, mirror=False, group='wheel', lods=(1,), line=False, coarse=((.07, .07), (.2, .2)))
    solid_uv(m, *lathe([(x0 - .052, r * .93), (x0 - .010, r * .955), (x0 + .010, r * .965), (x0 + .016, r * 1.0), (x0 + .008, r * 1.035), (x0 - .010, r * 1.02)], 56), 'steel', 'wheel', (0,), 45)
    solid_uv(m, *lathe([(x0 - .05, r * .92), (x0 + .012, r * .98)], 28), 'steel', 'wheel', (1,), 45)
    P, T = lathe([(x0 - .045, r * .95), (-w * .30, r * .90)], 40)
    solid(m, P, _inward(P, T), 'steel', 'wheel', (0, 1), 60, occ=.4)
    solid_uv(m, *lathe([(x0 - .064, .03), (x0 - .064, r * .7), (x0 - .076, r * .7)], 32), 'disc', 'wheel', (0,), 30, .6)
    if cap:
        solid_uv(m, *lathe([(x0 + .022, .0001), (x0 + .020, r * .18), (x0 + .012, r * .27), (x0 - .010, r * .30)], 32), 'plastic', 'wheel', (0, 1), 40)
    for i in range(5):
        a = 2 * np.pi * (i + .5) / 5
        P, T = lathe([(x0 - .014, .012), (x0 + .004, .0112), (x0 + .009, .008), (x0 + .009, .0001)], 6)
        solid(m, P + [0, np.cos(a) * r * .375, np.sin(a) * r * .375], T, 'steel', 'wheel', (0,), 30)
    solid_uv(m, *lathe([(x0 - .02, .0001), (x0 - .03, r)], 16), 'steel', 'wheel', (2,), 50)


# ---------------------------------------------------------------- lamps
def housing(m, fn, shape, depth, mat='trim', side=.006, mirror=True, inner='trim', step=(.06, .05), lods=(0, 1), mid=None):
    """Pocket behind a lamp or a vent: a rim behind the rolled edge of the sheet, walls that go in and a floor.
    mid: the pocket continues in the other half of the car, no wall there."""
    g = shape.buffer(-side * .4)
    # Offset, depth, 0 = faces outwards like the sheet or 1 = wall, light.
    wall = ((-.014, .0166, 0, .35), (.0004, .0160, 0, .5), (.0004, .0160, 1, .6), (.004, max(depth * .5, .022), 1, .5), (.010, depth, 1, .32))
    for q in polys(g):
        q = shapely.geometry.polygon.orient(q, 1.0)
        r = _ring_of(q, step)
        w = _out(r)
        k = len(r)
        i = np.arange(k)
        j = (i + 1) % k
        if mid is not None:
            h = np.abs(r[:, 0] - mid) < side
            r[h, 0] = mid
            w[h, 0] = 0
            keep = ~(h[i] & h[j])
            i, j = i[keep], j[keep]
        rows = []
        for inset, dp, kind, lt in wall:
            p, n, o = lift(fn, r - w * inset, w + 1e-9)
            rows.append((p - n * dp, -o if kind else n, np.full(k, lt)))
        P, N, A = (np.concatenate([x[c] for x in rows]) for c in range(3))
        T = np.concatenate([np.concatenate([np.stack([a * k + i, a * k + j, (a + 1) * k + j], 1), np.stack([a * k + i, (a + 1) * k + j, (a + 1) * k + i], 1)]) for a in (0, 2, 3)])
        f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
        bad = (f * N[T[:, 0]]).sum(1) < 0
        T[bad] = T[bad][:, ::-1]
        m.add('body', lods, P, N, T, mat, A, None, mirror)
    f = g.buffer(-.008) if mid is None else g.buffer(-.008).union(g.buffer(-.008).intersection(shapely.geometry.box(mid - 1, -9, mid + side * 3, 9)).envelope.intersection(g))
    panel(m, fn, f, inner, step, None, mirror=mirror, lods=lods, drop=depth, line=False, occ=.4)


def band(m, fn, shape, rows, mat, group='body', lods=(0, 1), mirror=True, step=(.05, .04), occ=1.0, hard=True):
    """Strip along the outline of a shape on a surface, for the edges of a door and the frame it closes against.
    rows: (offset to the inside, depth or function of the height, light). It faces away from the shape where the rows run into the depth,
    and outwards where they run along the surface."""
    out = []
    for g in polys(shape):
        g = shapely.geometry.polygon.orient(g, 1.0)
        r = _ring_of(g, step)
        P, n, o = lift(fn, r, _out(r))
        z = P[:, 2]
        k = len(r)
        i = np.arange(k)
        j = (i + 1) % k
        R = [P - o * a - n * np.broadcast_to(d(z) if callable(d) else d, k)[:, None] for a, d, _ in rows]
        for a in range(len(rows) - 1):
            p = np.concatenate([R[a], R[a + 1]])
            t = np.concatenate([np.stack([i, j, j + k], 1), np.stack([i, j + k, i + k], 1)])
            along = R[a + 1] - R[a]
            # Direction across the strip, turned to the side that can be seen.
            e = np.roll(R[a], -1, 0) - np.roll(R[a], 1, 0)
            nn = np.cross(e, along)
            nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-12)
            deep = np.abs((along * n).sum(1)) > np.abs((along * o).sum(1))
            want = np.where(deep[:, None], o if hard else -o, n)
            nn *= np.sign((nn * want).sum(1, keepdims=True) + 1e-12)
            N = np.concatenate([nn, nn])
            f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
            bad = (f * N[t[:, 0]]).sum(1) < 0
            t[bad] = t[bad][:, ::-1]
            m.add(group, lods, p, N, t, mat, occ * np.concatenate([np.full(k, rows[a][2]), np.full(k, rows[a + 1][2])]), None, mirror)
        out.append(R)
    return out


def _ring_of(q, step):
    from carkit import _densify
    return _densify(np.asarray(q.exterior.coords)[:-1], step)


def _out(r):
    from carkit import _outward
    return _outward(r, np.zeros(len(r), bool))


def projector(m, at, r=.034, aim=(0, 1, 0), mirror=True, depth=.05):
    """Round lamp: bright ring, dark cone and a glass ball."""
    a = np.array(aim, float)
    a /= np.linalg.norm(a)
    ref = np.array([0, 0, 1.0])
    s = np.cross(a, ref)
    s /= np.linalg.norm(s)
    B = np.stack([a, s, np.cross(a, s)], 1)
    place = lambda P: P @ B.T + at
    for prof, mat, occ in (([(-.012, r * 1.16), (.004, r * 1.18), (.008, r * 1.10), (.004, r * 1.0), (-.006, r * .97)], 'chrome', 1), ([(-.004, r * .99), (-.022, r * .93), (-.030, r * .85)], 'trim', .5)):
        P, T = lathe(prof, 28)
        T = _inward(P, T) if mat == 'trim' else T
        solid(m, place(P), T if mat == 'trim' else _facing(P, T), mat, 'body', (0,), 40, mirror, occ)
    w = np.radians(np.linspace(0, 82, 8))
    P, T = lathe([(-.034 + np.cos(q) * r * .85, max(np.sin(q) * r * .90, 1e-4)) for q in w], 24)
    solid(m, place(P), _facing(P, T), 'bulb', 'body', (0, 1), 60, mirror)


def _facing(P, T):
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    return T[:, ::-1] if f[:, 0].sum() < 0 else T


# ---------------------------------------------------------------- things on the doors
def bowl(sk, y, z, ry=.078, rz=.034, depth=.015):
    """Hollow behind a door handle, pressed into the sheet."""
    s0 = float(sk.S(y))

    def f(s, t, x, yy):
        q = (np.abs((s - s0) / ry)) ** 2.6 + (np.abs((t - z) / rz)) ** 2.6
        return np.where((q < 1) & (np.abs(yy - y) < .3), -depth * (1 - np.clip(q, 0, 1)) ** 1.4, 0)
    sk.feats.append(f)
    return (s0, z, ry * 1.05, rz * 1.12, .011)


def handle(m, sk, y, z, length=.205, mat='paint', lock=False, tilt=0.0, mirror=True):
    """Pull handle in front of its hollow."""
    p, n, _ = lift(sk, np.array([[float(sk.S(y)), z]]))
    p, n = p[0], n[0]
    # The bar is a little bowed away from the door and thinner in the middle.
    def bend(P):
        t = P[:, 1] / (length / 2)
        P = P.copy()
        P[:, 0] += .006 * (1 - t ** 2) - .013 * smooth(.80, 1.0, np.abs(t))
        P[:, 2] *= 1 - .16 * (1 - t ** 2)
        return P
    P, T = rbox((.019, length, .029), .009, 3, bend)
    # More rows along the bar, so that the bend is round.
    ry = np.degrees(np.arctan2(-n[2], n[0]))
    rz = np.degrees(np.arctan2(n[1], n[0]))
    solid(m, P, T, mat, 'body', (0, 1), 50, mirror, at=pose(p + n * .0235, rx=tilt, ry=ry, rz=rz))
    if lock:
        q, qn, _ = lift(sk, np.array([[float(sk.S(y - length / 2 - .022)), z]]))
        P, T = lathe([(-.004, .0105), (.0015, .0105), (.0030, .0085), (.0020, .0001)], 18)
        solid(m, P, _facing(P, T), 'chrome', 'body', (0,), 40, False, at=pose(q[0], ry=ry, rz=rz))


def door_mirror(m, at, size=(.215, .115, .175), arm=(.80, .0, 1.18), mat='paint', truck=False):
    """Housing with a rounded front, black foot and the glass set into its back side."""
    w, d, h = size

    def bend(P):
        P = P.copy()
        # Rounded towards the front, slimmer to the outside.
        t = np.clip(P[:, 0] / w + .5, 0, 1)
        k = 1 - .20 * t ** 2
        P[:, 2] *= k
        front = np.clip(P[:, 1] / d + .5, 0, 1)
        P[:, 0] *= 1 - .10 * front
        P[:, 2] *= 1 - .16 * front
        P[:, 1] -= .030 * t ** 2
        return P
    P, T = rbox((w, d, h), .042, 5, bend)
    solid(m, P, T, mat, 'body', (0, 1, 2), 60, True, at=pose(at, rz=-6))
    # Black shell below and the frame around the glass.
    P, T = rbox((w * .99, d * 1.03, h * .30), .030, 4, bend)
    solid(m, P, T, 'plastic', 'body', (0, 1), 60, True, at=pose(np.array(at) + [0, -.001, -h * .345], rz=-6))
    fr = ring([(-w * .47, -h * .43, .030), (w * .43, -h * .37, .040), (w * .43, h * .37, .040), (-w * .47, h * .43, .030)])

    def back(q):
        return move(np.stack([q[:, 0], np.full(len(q), -d / 2 - .0015) - .030 * np.clip(q[:, 0] / w + .5, 0, 1) ** 2, q[:, 1]], 1), pose(at, rz=-6))
    g = Polygon(fr)
    panel(m, back, g.difference(g.buffer(-.010)), 'plastic', (.05, .05), FINE, lods=(0, 1), line=False, drop=-.002)
    panel(m, back, g.buffer(-.010), 'mirror', (.06, .06), None, lods=(0, 1), line=False, drop=.004)
    a, b = np.array(arm, float), np.array(at, float) + [-w * .30, -.005, -h * .36]
    P, T = sweep(np.stack([a, a * .6 + b * .4 + [0, 0, -.006], b]), ring([(-.034, -.014, .012), (.034, -.014, .012), (.034, .014, .012), (-.034, .014, .012)]) * [1, 1], up=(0, 0, 1))
    solid(m, P, T, 'plastic', 'body', (0, 1), 50, True)
    # Repeater lamp in the front edge.
    box(m, (w * .50, .010, .013), .004, 'amber', lods=(0,), k=2, mirror=True, at=pose(np.array(at) + [w * .10, d * .455, h * .02], rz=-10))


def wiper(m, a, b, off, blade=.022):
    """Arm and blade between two points on the glass. off: normal of the glass."""
    a, b, n = np.array(a, float), np.array(b, float), np.array(off, float)
    n /= np.linalg.norm(n)
    t = np.linspace(0, 1, 8)[:, None]
    p = a + (b - a) * t + n * (.010 + .004 * np.sin(np.pi * t))
    sq = np.array([(-.5, 0), (.5, 0), (.30, .55), (0, 1.0), (-.30, .55)])
    P, T = sweep(p, sq * [.014, .016], up=n)
    solid(m, P, T, 'plastic', 'body', (0, 1), 40, False)
    P, T = sweep(a + (b - a) * t + n * .0025, np.array([(-.5, 0), (.5, 0), (.3, 1), (-.3, 1)]) * [.007, .009], up=n)
    solid(m, P, T, 'rubber', 'body', (0,), 40, False)


def wiper_arm(m, foot, to, n):
    foot, to, n = np.array(foot, float), np.array(to, float), np.array(n, float) / np.linalg.norm(n)
    t = np.linspace(0, 1, 7)[:, None]
    p = foot + (to - foot) * t + n * (.012 + .016 * np.sin(np.pi * t ** .8))
    P, T = sweep(p, ring([(-.007, -.004, .003), (.007, -.004, .003), (.007, .004, .003), (-.007, .004, .003)]), up=n, scale=np.linspace(1.35, .75, 7))
    solid(m, P, T, 'plastic', 'body', (0, 1), 40, False)
    P, T = lathe([(-.012, .017), (.010, .016), (.015, .011), (.016, .0001)], 16, 'z')
    solid(m, P, outside(P, T), 'plastic', 'body', (0,), 40, False, at=pose(foot))


# ---------------------------------------------------------------- inside
def seat(m, x, y, z, w=.50, mat='fabric', lean=16, head=True, mirror=False):
    """Seat with bolsters. z: height of the floor below it."""
    def cush(P):
        P = P.copy()
        t = np.abs(P[:, 0]) / (w / 2)
        P[:, 2] += .030 * smooth(.55, .95, t) * (P[:, 2] > 0) - .012 * (1 - t ** 2) * (P[:, 2] > 0)
        return P

    def back(P):
        P = P.copy()
        t = np.abs(P[:, 0]) / (w / 2)
        P[:, 1] += (.038 * smooth(.50, .95, t) - .010 * (1 - t ** 2)) * (P[:, 1] > 0)
        P[:, 0] *= 1 - .22 * smooth(.12, .36, P[:, 2])
        return P
    for size, r, f, at, rx in (((w, .52, .15), .05, cush, (x, y, z + .29), 4), ((w * .96, .13, .66), .05, back, (x, y - .30, z + .66), -lean)):
        at_ = pose(at, rx=-rx if size[2] > .3 else rx)
        solid(m, *_fine(size, r, f, 4), mat, 'body', (0,), 60, mirror, at=at_)
        box(m, size, r, mat, at_, (1,), mirror, k=2)
    if head:
        a = np.radians(lean)
        top = np.array([x, y - .30 - np.sin(a) * .42, z + .66 + np.cos(a) * .42])
        box(m, (.27, .10, .19), .042, mat, pose(top, rx=lean * .7), (0, 1), mirror, k=3)
        for s in (-.07, .07):
            solid(m, *tube([top + [s, .004, -.05], top + [s, .030, -.16]], .006, 6), 'chrome', 'body', (0,), 60, mirror)
    box(m, (w * .8, .42, .20), .02, 'trim', lods=(0,), k=2, mirror=mirror, at=pose((x, y, z + .11)))


def _fine(size, r, f, n=5):
    """Rounded box with extra rows, so that it can be bent."""
    P, T = rbox(size, r, 2 if min(size) > .05 else 1)
    h = np.array(size) / 2
    for ax in range(3):
        if h[ax] * 2 < .2:
            continue
        for c in np.linspace(-h[ax] + r, h[ax] - r, n)[1:-1]:
            P, T = cut(P, T, ax, c)
    return f(P), T


def cut(P, T, ax, c):
    """Splits triangles at a plane, keeps both halves."""
    d = P[:, ax] - c
    out, new, o = [], [], len(P)
    s = np.sign(np.where(np.abs(d) < 1e-7, 0, d))
    st = s[T]
    whole = ~((st.min(1) < 0) & (st.max(1) > 0))
    for t in T[~whole]:
        q = []
        for a, b in ((0, 1), (1, 2), (2, 0)):
            i, j = t[a], t[b]
            q.append(i)
            if s[i] * s[j] < 0:
                k = d[i] / (d[i] - d[j])
                new.append(P[i] + (P[j] - P[i]) * k)
                q.append(o + len(new) - 1)
        side = lambda v: s[v] if v < o else 0
        for sg in (1, -1):
            v = [i for i in q if side(i) in (sg, 0)]
            out += [(v[0], v[i], v[i + 1]) for i in range(1, len(v) - 1)]
    if new:
        P = np.concatenate([P, np.array(new)])
        T = np.concatenate([T[whole], np.array(out, int)])
    return P, T


def steering(m, at, r=.185, tilt=28):
    t = np.linspace(0, 2 * np.pi, 28, endpoint=False)
    path = np.stack([np.cos(t) * r, np.zeros(28), np.sin(t) * r], 1)
    w = np.linspace(0, 2 * np.pi, 8, endpoint=False)
    P, T = sweep(path, np.stack([np.cos(w), np.sin(w)], 1) * .0145, up=(0, 1, 0), loop=True)
    M_ = pose(at, rx=tilt)
    solid(m, P, T, 'trim', 'body', (0, 1), 60, at=M_)
    box(m, (.17, .05, .11), .024, 'trim', lods=(0, 1), k=3, at=M_)
    for a in (0, 180, 270):
        c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
        P, T = sweep([(c * .06, .0, s * .05), (c * r * .97, -.004, s * r * .97)], ring([(-.017, -.006, .004), (.017, -.006, .004), (.017, .006, .004), (-.017, .006, .004)]), up=(0, 1, 0))
        solid(m, P, T, 'trim', 'body', (0,), 40, at=M_)


def number_plate(m, at, rx=0.0, back=False, size=(.52, .112)):
    """Plain plate with an invented number, drawn by the client. u, v: place on the plate."""
    w, h = size
    box(m, (w + .02, .008, h + .02), .003, 'plastic', lods=(0, 1), k=1, at=pose(at, rx=rx, rz=180 if back else 0))
    q = Polygon(ring([(-w / 2, -h / 2, .008), (w / 2, -h / 2, .008), (w / 2, h / 2, .008), (-w / 2, h / 2, .008)]))
    B = pose(at, rx=rx, rz=180 if back else 0)
    panel(m, lambda a: move(np.stack([a[:, 0], np.full(len(a), .0058), a[:, 1]], 1), B), q, 'plate', (.3, .2), None, mirror=False, lods=(0, 1), line=False, flip=True,
          uv=lambda a, p: np.stack([.5 - a[:, 0] / w, .5 - a[:, 1] / h], 1))


# ---------------------------------------------------------------- frame
def arch_liner(m, y, z, r, x0, x1, a0=0, a1=204):
    """Dark well above a wheel."""
    P, T = lathe([(x0, r), (x1, r)], 18, 'x', a0, a1)
    solid(m, P + [0, y, z], _inward(P, T), 'under', 'body', (0, 1), 60, True, .55)
    q = Polygon(np.vstack([circle(0, 0, r, 20, a0, a1)]))
    panel(m, lambda a: np.stack([np.full(len(a), x0), a[:, 0] + y, a[:, 1] + z], 1), q, 'under', (.3, .3), None, lods=(0, 1), line=False, occ=.4)


def axle(m, y, z, half, dead=True):
    """Axle, differential, springs and dampers."""
    solid(m, *tube([(-half, y, z), (half, y, z)], .042, 12), 'under', 'body', (0, 1), 50, occ=.5)
    if dead:
        box(m, (.30, .27, .26), .10, 'under', lods=(0, 1), k=4, at=pose((.02, y, z)), occ=.5)
    solid(m, *tube([(half * .60, y - .06, z - .02), (half * .52, y - .16, z + .27)], .030, 10), 'under', 'body', (0,), 50, True, .5)
    for i in range(3):
        P, T = _fine((.062, 1.10 - .28 * i, .010), .003, lambda P: P + np.stack([P[:, 0] * 0, P[:, 0] * 0, -.10 * (1 - (P[:, 1] / .55) ** 2)], 1))
        solid(m, P, T, 'under', 'body', (0,), 40, True, .5, at=pose((half * .72, y, z + .155 - .012 * i)))


def rails(m, y0, y1, x, z, h=.12):
    box(m, (.07, y1 - y0, h), .008, 'under', lods=(0, 1), k=1, mirror=True, occ=.5, at=pose((x, (y0 + y1) / 2, z)))
    for y in np.linspace(y0 + .2, y1 - .3, 5):
        box(m, (2 * x, .06, .07), .006, 'under', lods=(0,), k=1, mirror=False, occ=.4, at=pose((0, y, z)))


def exhaust(m, path, r=.030):
    solid(m, *tube(path, r, 10), 'under', 'body', (0,), 50, occ=.6)
