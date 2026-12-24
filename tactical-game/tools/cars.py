"""Modern vehicles of no real make: python cars.py pickup|van|sedan|armored ... -> .cache/out/cars/<name>.npz and .json
Every shape here is drawn from general proportions of today's vehicles. No badge, name or design of a manufacturer is copied."""
import json
import os
import sys
import time
import numpy as np
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union
from carkit import *
from carparts import *

OUT = os.environ.get('ASSET_CACHE', os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache')) + '/out/cars'
os.makedirs(OUT, exist_ok=True)


def path3(rows, n):
    """Smooth line through points, n samples, evenly spread."""
    r = np.asarray(rows, float)
    d = np.append(0, np.cumsum(np.linalg.norm(np.diff(r, axis=0), axis=1)))
    f = PchipInterpolator(d, r)
    q = f(np.linspace(0, d[-1], n * 8))
    l = np.append(0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1)))
    return np.stack([np.interp(np.linspace(0, l[-1], n), l, q[:, i]) for i in range(r.shape[1])], 1)


def along(pts, n):
    """n samples evenly along a line of points."""
    r = np.asarray(pts, float)
    l = np.append(0, np.cumsum(np.linalg.norm(np.diff(r, axis=0), axis=1)))
    return np.stack([np.interp(np.linspace(0, l[-1], n), l, r[:, i]) for i in range(r.shape[1])], 1)


class Cab:
    """Upper part of a car: windscreen, roof and back as surfaces, side surface from the skin, and the painted frame that joins them."""

    def __init__(self, m, sk, screen, roof, back, x_screen, z_screen, x_roof, y_roof, x_back, z_back, door_line, breaks, seg=(9, 5, 12, 5, 9), crown=(.050, .046)):
        """x_screen: half width of the glass at its lower and upper edge, z_screen the heights. door_line: (y, z) round the doors, bottom front to bottom rear.
        breaks: indices in door_line where the front corner begins and ends and where the rear corner begins and ends.
        crown: how much lower the upper edge of the glass and of the back lies at the sides."""
        self.sk, self.screen, self.roof, self.back = sk, screen, roof, back
        z0, z1 = z_screen
        ws = lambda z: x_screen[0] + (x_screen[1] - x_screen[0]) * (z - z0) / (z1 - crown[0] - z0)
        self.ws = ws
        self.sag = lambda x: crown[0] * np.abs(np.asarray(x) / x_screen[1]) ** 2.4
        self.sag_back = lambda x: crown[1] * np.abs(np.asarray(x) / x_back[1]) ** 2.4
        S = lambda q: np.stack([q[:, 0], screen(q[:, 0], q[:, 1]), q[:, 1]], 1)
        R = lambda q: np.stack([q[:, 0], q[:, 1], roof(q[:, 0], q[:, 1])], 1)
        B = lambda q: np.stack([q[:, 0], back(q[:, 0], q[:, 1]), q[:, 1]], 1)
        self.S, self.Rf, self.B = S, R, B
        xr, (yf, yr) = x_roof, y_roof
        zb0, zb1 = z_back
        xb = lambda z: x_back[0] + (x_back[1] - x_back[0]) * (z - zb0) / (zb1 - crown[1] - zb0)
        self.xb = xb
        # Strips between glass and roof and between roof and back.
        k = 14
        u = np.linspace(0, 1, k)
        a, b = np.stack([u * x_screen[1], z1 - self.sag(u * x_screen[1])], 1), np.stack([u * xr, np.full(k, yf)], 1)
        self.header = bridge(S(a), R(b), _dir(S, a, (0, 1)), _dir(R, b, (0, -1)))
        a, b = np.stack([u * xr, np.full(k, yr)], 1), np.stack([u * x_back[1], zb1 - self.sag_back(u * x_back[1])], 1)
        self.tail = bridge(R(a), B(b), _dir(R, a, (0, -1)), _dir(B, b, (0, -1)))
        # The frame: from the line round the doors to the edges of glass, roof and back.
        dl = np.asarray(door_line, float)
        i0, i1, i2, i3 = breaks
        cuts = [dl[:i0 + 1], dl[i0:i1 + 1], dl[i1:i2 + 1], dl[i2:i3 + 1], dl[i3:]]
        E1 = []
        for c, n in zip(cuts, seg):
            E1.append(along(c, n + 1)[:-1])
        E1 = np.concatenate(E1 + [dl[-1:]])
        side = lambda q: sk(np.stack([sk.S(q[:, 0]), q[:, 1]], 1))
        A3 = side(E1)
        d = np.gradient(E1, axis=0)
        o = np.stack([-d[:, 1], d[:, 0]], 1)
        o /= np.linalg.norm(o, axis=1, keepdims=True)
        mid = np.array([E1[:, 0].mean(), dl[0, 1]])
        o *= np.sign(((E1 - mid) * o).sum(1, keepdims=True))
        o = _soft(o, 2)
        ta = _dir(side, E1, o)
        e = np.linspace(0, 1, seg[1] + 1)
        t = np.linspace(0, 1, seg[0] + 1)
        z = z0 + (z1 - crown[0] - z0) * t
        P1, D1 = S(np.stack([ws(z), z], 1)), _dir(S, np.stack([ws(z), z], 1), (-1, 0))
        P2, D2 = self.header(np.stack([np.ones(len(e)), e], 1)), _dir(self.header, np.stack([np.ones(len(e)), e], 1), (-1, 0))
        y = np.linspace(yf, yr, seg[2] + 1)
        q = np.stack([np.full(len(y), xr), y], 1)
        P3, D3 = R(q), _dir(R, q, (-1, 0))
        e = np.linspace(0, 1, seg[3] + 1)
        P4, D4 = self.tail(np.stack([np.ones(len(e)), e], 1)), _dir(self.tail, np.stack([np.ones(len(e)), e], 1), (-1, 0))
        z = np.linspace(zb1 - crown[1], zb0, seg[4] + 1)
        q = np.stack([xb(z), z], 1)
        P5, D5 = B(q), _dir(B, q, (-1, 0))
        E2 = np.concatenate([P1[:-1], P2[:-1], P3[:-1], P4[:-1], P5])
        tb = np.concatenate([D1[:-1], D2[:-1], D3[:-1], D4[:-1], D5])
        self.E1, self.E2, self.A3 = E1, E2, A3
        n = len(E1)
        self.nodes = np.linspace(0, 1, n)
        self.frame = bridge(A3, E2, ta, tb, .50)
        self.seg = seg

    def body(self, m, rib=None, mat='paint', roof_step=(.12, .16)):
        n = len(self.nodes)
        w = self.nodes
        box_ = np.concatenate([np.stack([w, np.zeros(n)], 1), np.stack([w[::-1], np.ones(n)], 1)])
        panel(m, self.frame, Polygon(box_), mat, (1.02 / (n - 1), .17), RIM, line=False, coarse=((2.05 / (n - 1), .34), (4.1 / (n - 1), .6)), flip=self._flip())
        # Roof with its two strips as one sheet.
        k = 9
        u = np.linspace(0, 1, k)

        def fn(q):
            """v: 0-1 strip above the glass, 1-2 roof, 2-3 strip above the back."""
            a, v = q[:, 0], q[:, 1]
            r = np.stack([a * self.x_r, self.y0 + (self.y1 - self.y0) * np.clip(v - 1, 0, 1)], 1)
            p = self.Rf(r)
            if rib:
                p[:, 2] += rib(p[:, 0], p[:, 1])
            h, t = self.header(np.stack([a, np.clip(v, 0, 1)], 1)), self.tail(np.stack([a, np.clip(v - 2, 0, 1)], 1))
            return np.where((v < 1)[:, None], h, np.where((v > 2)[:, None], t, p))
        fn_ = fn
        rows = np.concatenate([[0, .35, .7], np.linspace(1, 2, 10), [2.3, 2.65, 3]])
        g = np.stack(np.meshgrid(np.linspace(0, 1, 15), rows), -1).reshape(-1, 2)
        sh = Polygon([(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (0, 3), (0, 2), (0, 1)])
        panel(m, fn_, sh, mat, (1 / 14, .125), RIM, pts=[g], mid=0.0, line=False, coarse=((1 / 6, .25), (.5, .5)), flip=True)
        self.top = fn_

    def setup(self, xr, y):
        self.x_r, (self.y0, self.y1) = xr, y
        return self

    def _flip(self):
        q = np.array([[.3, .5]])
        _, n, _ = lift(self.frame, q)
        return bool(n[0, 0] < 0)


def _dir(fn, q, d, h=1e-3):
    """Unit direction in space of a direction in the drawing."""
    d = np.broadcast_to(np.asarray(d, float), q.shape)
    v = fn(q + d * h) - fn(q - d * h)
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)


def _soft(v, n):
    for _ in range(n):
        w = v.copy()
        w[1:-1] = v[:-2] + 2 * v[1:-1] + v[2:]
        v = w / np.linalg.norm(w, axis=1, keepdims=True)
    return v


def flare(sk, y, z, r, amount=.022, reach=.12):
    """Wing that swells round a wheel."""
    def f(s, t, x, yy):
        d = np.hypot(yy - y, t - z) - r
        return amount * (1 - smooth(-.005, reach, d)) * (np.abs(yy - y) < r + reach) * smooth(.3, .42, t)
    sk.feats.append(f)


def arch_ring(y, z, r0, r1, sk, a0=-9, a1=189, n=44):
    """Polygon of the trim round a wheel in the drawing of the skin."""
    o, i = circle(y, z, r1, n, a0, a1), circle(y, z, r0, n, a0, a1)
    q = np.concatenate([o, i[::-1]])
    return Polygon(np.stack([sk.S(q[:, 0]), q[:, 1]], 1))


def sided(sk, pts):
    """Points (y, z[, radius]) of the side view in the drawing of the skin."""
    return [(float(sk.S(p[0])), *p[1:]) for p in pts]


def fronted(sk, pts):
    return [(float(sk.F(p[0])), *p[1:]) for p in pts]


# What belongs to the front door on the left, which can be opened.
DOOR = dict(body='door', glass='dglass', cabin='dcabin')


# ================================================================ pickup
def pickup():
    """Double cab pickup, 5.34 x 1.90 x 1.83 m, wheelbase 3.15 m."""
    m = Mesh()
    ax, zw, Rt = 1.575, .386, .388
    Ra = .452
    zc = curve([-2.9, -1.0, .8, 2.1, 2.5], [1.052, 1.012, .985, .950, .925])
    base = table([-2.9, -2.0, -1.0, 0, 1.0, 1.8, 2.5], [.30, .40, .50, .62, .76, .90, 1.0, 1.10, 1.25], [
        [-.105, -.100, -.095, -.095, -.095, -.100, -.105],
        [-.052, -.050, -.045, -.045, -.045, -.050, -.052],
        [-.026, -.024, -.022, -.022, -.022, -.024, -.026],
        [-.010, -.009, -.008, -.008, -.008, -.009, -.010],
        [-.003, -.003, -.002, -.002, -.002, -.003, -.003],
        [-.004, -.004, -.004, -.004, -.004, -.004, -.004],
        [-.008, -.009, -.010, -.010, -.010, -.008, -.008],
        [-.014, -.016, -.019, -.019, -.019, -.016, -.014],
        [-.026, -.030, -.036, -.036, -.036, -.030, -.026]])
    ZB = 1.168

    def off_s(y, z):
        o = base(y, z) + crease(z, zc(y), -.20, .009)
        up = np.clip(z - ZB, 0, 2)
        return o + crease(z, ZB, -.150, .010) - .115 * up ** 2

    ff = curve([.30, .36, .42, .48, .56, .64, .72, .82, .92, 1.0, 1.08, 1.2], [-.150, -.085, -.040, -.012, 0, 0, -.012, -.030, -.044, -.058, -.078, -.12])
    fr = curve([.40, .55, .70, .9, 1.1, 1.25], [-.02, -.006, 0, 0, -.004, -.012])
    sk = Skin(.93, 2.475, -2.79, (.50, .62, 2.5), (.075, .075, 2.2), .070, .022, .036, -.1, lambda x, z: ff(z), off_s, lambda x, z: fr(z) - .008 * smooth(.76, .78, z) * (1 - smooth(.97, .99, z)) * (1 - smooth(.42, .70, x)))
    flare(sk, ax, zw, Ra)
    flare(sk, -ax, zw, Ra)
    # Lower door line: a soft step that rises towards the rear.
    zl = curve([-1.1, 1.05], [.625, .535])

    def scoop(s, t, x, y):
        d = zl(y) - t
        return -.016 * smooth(-.004, .014, d) * (1 - smooth(.05, .17, d)) * smooth(-1.10, -.85, y) * (1 - smooth(.80, 1.02, y))
    sk.feats.append(scoop)
    dense = [bowl(sk, .040, .955), bowl(sk, -.827, .968)]

    # ---- bonnet and wings
    zh = curve([.9, 1.2, 1.6, 2.0, 2.25, 2.42, 2.6], [1.214, 1.200, 1.174, 1.136, 1.104, 1.074, 1.03])
    xd = lambda y: .50 - .085 * (y - 1) / 1.4

    def hood(x, y):
        k = smooth(xd(y) + .035, xd(y) - .012, x) * (1 - smooth(2.05, 2.40, y))
        return zh(y) - .062 * (x / .8) ** 2.2 + .015 * k
    wing, inv, flat = sk.over(hood, .055)
    F, S, R_ = sk.F, sk.S, sk.R
    sa = float(F(.715))
    # Gap between bonnet and wing, from the lamp to the windscreen.
    top_pts = np.array([(.752, 2.20), (.782, 2.02), (.800, 1.75), (.803, 1.40), (.795, 1.02)])
    shut = path3(np.vstack([[(sa, 1.010)], inv(top_pts)]), 26)
    # The front part of the bonnet reaches back to where the bend over the edge has ended everywhere.
    k1 = int(np.argmax(shut[:, 1] - flat(shut[:, 0]) > .005))
    ss = np.linspace(0, 1, 20)
    st = np.stack([ss * shut[k1, 0], flat(ss * shut[k1, 0]) + (shut[k1, 1] - flat(shut[k1, 0])[0]) * ss + .012 * (1 - ss)], 1)
    st[-1] = shut[k1]
    lip = np.array([(0, 1.004), *[(float(F(x)), 1.004 + .006 * x / .7) for x in np.linspace(.1, .66, 7)]])
    nose = Polygon(np.concatenate([lip, shut[:k1 + 1], st[:-1][::-1]]))
    dome = [np.stack([xd(y) + e, y], 1) for y in [np.linspace(1.03, 2.38, 24)] for e in (-.018, .002, .022, .042)]
    panel(m, wing, nose, 'paint', (.09, .030), mid=0.0, seam=st, feats=[inv(d[-9:]) for d in dome])
    sp = wing(st)[:, :2]
    hs = wing(shut[k1:])[:, :2]
    yc = curve([0, .4, .8], [1.066, 1.048, .985])
    cowl = np.array([(x, float(yc(x))) for x in np.linspace(.795, 0, 9)])
    hs[-1] = cowl[0]
    H = lambda q: np.stack([q[:, 0], q[:, 1], hood(np.abs(q[:, 0]), q[:, 1])], 1)
    panel(m, H, Polygon(np.concatenate([sp[:-1], hs, cowl[1:]])), 'paint', (.075, .12), mid=0.0, seam=sp, feats=dome)

    # Wing: from the lamp over the wheel to the door.
    arch = lambda a0, a1, n=36, y=ax, r=Ra: np.stack([S(circle(y, zw, r, n, a0, a1)[:, 0]), circle(y, zw, r, n, a0, a1)[:, 1]], 1)
    door_f = [(.800, 1.150), (.846, 1.02), (.868, .82), (.862, .58), (.850, .462)]
    df = path3(door_f, 24)
    a_wing = np.degrees(np.arcsin((.655 - zw) / Ra))
    lamp_low = [(2.035, .930), (2.095, .900)]
    foot = inv(np.array([(.784, 1.000), (.815, .955), (.846, .895), (.868, .850)]))
    ws_ = np.concatenate([
        shut[::-1][:0:-1] * 1.0 if False else shut,
        foot[:-1], np.array([[float(S(.822)), 1.150]]),
        np.stack([S(df[:, 0]), df[:, 1]], 1),
        np.array([[float(S(1.02)), .405]]),
        arch(180 + 2, a_wing, 38),
        np.array(sided(sk, [(1.985, .80), *lamp_low[:1]])),
        np.array(sided(sk, [(2.02, .978)])), np.array([[float(F(.80)), 1.012]])])
    zcf = lambda e: np.stack([S(np.linspace(1.0, 2.1, 14)), zc(np.linspace(1.0, 2.1, 14)) + e], 1)
    creases = [zcf(e) for e in (-.016, -.004, .006, .018)]
    panel(m, wing, Polygon(ws_), 'paint', (.085, .035), feats=creases)

    # ---- doors
    ridge = lambda y0, y1: [np.stack([S(np.linspace(y0, y1, 12)), zc(np.linspace(y0, y1, 12)) + e], 1) for e in (-.016, -.004, .006, .018)] + [np.stack([S(np.linspace(y0, y1, 12)), zl(np.linspace(y0, y1, 12)) + e], 1) for e in (-.075, -.045, -.018, -.010, -.002, .006)]
    belt = 1.160
    Sz = lambda g: shapely.transform(g, lambda q: np.stack([S(q[:, 0]), q[:, 1]], 1))
    front = Polygon(ring([(.808, belt), *[tuple(q) for q in df[1:-2]], (.853, .4525, .026), (-.100, .452, .016), (-.100, belt)]))
    m.left = DOOR
    panel(m, sk, Sz(front), 'paint', (.085, .036), feats=ridge(.90, -.14), dense=dense[:1])
    m.left = {}
    rear = Polygon(ring([(-.100, belt), (-.100, .452, .016), (-.945, .452, .075), (-.957, .62), (-.958, .80), (-.955, .92), (-.948, 1.04), (-.937, belt)]))
    panel(m, sk, Sz(rear), 'paint', (.085, .036), feats=ridge(-.06, -1.0), dense=dense[1:])
    # Sill and the narrow side of the cab behind the doors.
    sill = Polygon([(1.02, .405), (.850, .462), (.80, .60), (-.90, .60), (-.90, 1.10), (-.937, belt), (-.937, ZB), (-1.056, ZB), (-1.058, .80), (-1.058, .405)]).difference(unary_union([front, rear]))
    sill = sill.buffer(-.0045, join_style='mitre').buffer(.0045, join_style='mitre')
    panel(m, sk, Sz(sill), 'paint', (.085, .036), feats=ridge(-.94, -1.065)[:4])

    # ---- upper cab
    ys = curve([1.19, 1.35, 1.55, 1.765], [1.088, .885, .640, .392])
    screen = lambda x, z: ys(z) - (.165 - .06 * (z - 1.19)) * x ** 2
    zr = curve([-1.002, -.852, -.56, -.2, .1, .28, .42], [1.782, 1.803, 1.822, 1.826, 1.812, 1.790, 1.762])
    roof = lambda x, y: zr(y) - .055 * (np.abs(x) / .585) ** 2.4
    back = lambda x, z: -1.060 + .10 * (z - 1.17) + .030 * (x / .7) ** 2
    dl = np.concatenate([path3([(.808, 1.166), (.56, 1.402), (.330, 1.612)], 10), ring([(.330, 1.612), (.262, 1.668, .085), (.12, 1.678)])[1:-1], path3([(.12, 1.678), (-.32, 1.690), (-.692, 1.678)], 10),
                         ring([(-.692, 1.678), (-.824, 1.668, .095), (-.857, 1.55)])[1:-1], path3([(-.857, 1.55), (-.897, 1.36), (-.937, 1.166)], 8)])
    i0 = 9
    n1 = len(ring([(.330, 1.612), (.262, 1.668, .085), (.12, 1.678)])) - 2
    n2 = len(ring([(-.692, 1.678), (-.824, 1.668, .095), (-.857, 1.55)])) - 2
    br = (i0, i0 + n1 + 1, i0 + n1 + 10, i0 + n1 + 10 + n2 + 1)
    cab = Cab(m, sk, screen, roof, back, (.772, .600), (1.196, 1.752), .585, (.285, -.917), (.800, .600), (1.10, 1.742), dl, br).setup(.585, (.285, -.917))
    ribs = lambda x, y: -.0065 * sum(smooth(.030, .016, np.abs(np.abs(x) - c)) for c in (0, .20, .40)) * smooth(-.88, -.81, y) * (1 - smooth(.08, .16, y))
    cab.body(m, ribs)
    panes = dict(front=[(.690, 1.192), (.560, 1.317), (.262, 1.600), (.215, 1.634, .05), (-.047, 1.650, .012), (-.043, 1.192, .006)], rear=[(-.157, 1.192, .006), (-.153, 1.652, .012), (-.742, 1.640, .05), (-.787, 1.560), (-.837, 1.360), (-.880, 1.192, .012)])
    upper = glass_and_frames(m, sk, cab, dl, panes, split=-.100, zb=ZB)
    door_way(m, sk, unary_union([Sz(front), upper]).buffer(.004).buffer(-.004), ZB)
    pane, clear = screen_glass(m, cab, (1.206, 1.742), sill=.024)
    # Back of the cab with its window.
    zz = np.linspace(1.10, 1.742 - .046, 8)
    xx = np.linspace(.600, 0, 9)[1:]
    bk = np.concatenate([[(0, 1.10)], np.stack([cab.xb(zz), zz], 1), np.stack([xx, 1.742 - cab.sag_back(xx)], 1)])
    win = ring([(0, 1.225), (.615, 1.225, .05), (.530, 1.640, .06), (.25, 1.668, .3), (0, 1.672)])
    panel(m, cab.B, Polygon(bk).difference(Polygon(win)), 'paint', (.14, .12), mid=0.0, flip=False, line=False)
    panel(m, cab.B, Polygon(win).buffer(-.002), 'glass', (.2, .2), None, mid=0.0, group='glass', drop=.006, line=False)
    panel(m, cab.B, Polygon(win).difference(_inset(win, .030)), 'gap', (.1, .1), None, mid=0.0, drop=.0085, line=False)
    q = Polygon([(0, .52), (.86, .52), (.835, 1.10), (0, 1.10)])
    panel(m, cab.B, q, 'paint', (.3, .3), None, mid=0.0, line=False)
    cowling(m, cab, lambda x: np.stack([x, yc(np.abs(x)), hood(np.abs(x), yc(np.abs(x)))], 1), 1.196)
    wipers(m, cab, 1.196)
    pillar_foot(m, cab, wing, foot)

    # ---- front
    grille = [(0, .994), (float(F(.453)), .996, .020), (float(F(.425)), .712, .050), (0, .710)]
    lamp_in, zl0 = .478, .874
    bump = np.concatenate([
        np.array([(0, .745), (float(F(.30)), .745), (float(F(.30)), .871)]), np.array([(float(F(lamp_in)), .868)]),
        np.array([(float(F(.62)), .878), (float(F(.74)), .888), (float(S(2.095)), .900), (float(S(2.035)), .930), (float(S(1.985)), .80)]),
        arch(a_wing, 17, 8), np.array([(float(F(.80)), .548), (float(F(.55)), .556), (0, .560)])])
    panel(m, sk, Polygon(bump).difference(Polygon(ring(grille)).buffer(.007)), 'paint', (.07, .035), mid=0.0)
    panel(m, sk, Polygon([(float(F(.4495)), .878), (float(F(.483)), .878), (float(F(.482)), .990), (float(F(.461)), .995)]), 'gloss', (.07, .035), LIP, drop=.002, line=False)
    vent = [(0, .528), (float(F(.560)), .526, .018), (float(F(.500)), .432, .024), (0, .428)]
    fog = [(float(F(.640)), .528, .014), (float(F(.800)), .530, .02), (float(F(.785)), .455, .03), (float(F(.655)), .450, .02)]
    low = np.concatenate([np.array([(0, .560), (float(F(.55)), .556), (float(F(.80)), .548)]), arch(17, 3, 4), np.array([(float(S(2.055)), .405), (float(F(.76)), .372), (float(F(.50)), .358), (0, .355)])])
    lowp = Polygon(low)
    skid = Polygon(ring([(0, .418), (float(F(.430)), .418, .012), (float(F(.350)), .345, .03), (0, .342)]))
    panel(m, sk, lowp.difference(Polygon(ring(vent))).difference(Polygon(ring(fog))).difference(skid), 'plastic', (.07, .035), mid=0.0)
    panel(m, sk, skid, 'satin', (.08, .04), LIP, mid=0.0, drop=-.006, line=False)
    front_grille(m, sk, grille, bars=((.945, .020), (.888, .020), (.831, .020), (.774, .020)), depth=.055)
    gv = Polygon(ring(vent))
    housing(m, sk, gv, .075, mat='plastic', inner='gap', mid=0.0)
    panel(m, sk, gv.buffer(.004), 'mesh', (.12, .06), None, mid=0.0, drop=.045, uv=lambda q, p: p[:, [0, 2]], line=False)
    for z in (.480,):
        bar = Polygon(ring([(0, z + .012), (float(F(.545)), z + .012), (float(F(.535)), z - .012), (0, z - .012)]))
        panel(m, sk, bar, 'plastic', (.1, .03), LIP, mid=0.0, drop=.016, line=False)
    gf = Polygon(ring(fog))
    housing(m, sk, gf, .055, mat='plastic', inner='trim')
    p, n, _ = lift(sk, np.array([[float(F(.724)), .492]]))
    projector(m, p[0] - n[0] * .012 + [0, 0, 0], .026, (n[0][0] * .35, 1, 0))
    lp = np.concatenate([
        np.array([(float(F(lamp_in + .010)), .990)]), np.array([(float(F(.60)), 1.000), (sa, 1.002), (float(F(.80)), 1.004), (float(S(2.10)), .990), (float(S(2.03)), .970)]),
        np.array([(float(S(2.045)), .937)]), np.array([(float(S(2.10)), .908), (float(F(.74)), .896), (float(F(.62)), .886), (float(F(lamp_in + .008)), .877)])])
    headlamp(m, sk, Polygon(ring([(*p_, .012) for p_ in lp])), [(.565, .940, .030), (.660, .945, .030)], drl=.876)
    number_plate(m, (0, float(sk(np.array([[0, .614]]))[0, 1]) + .008, .614), rx=0)

    # ---- load bed
    zt = 1.236
    side_top, binv, bflat = sk.over(lambda x, y: np.full(np.shape(x), zt), .020)
    y0 = -1.084
    e = sk.end
    rb = float(R_(.775))
    t1 = float(bflat(S(-2.0))[0]) + .052
    t2 = t1 - .034
    tl = [(float(S(-2.660)), .800, .012), (float(S(-2.655)), 1.196, .012), (float(R_(.79)), 1.196, .010), (float(R_(.79)), .800, .010)]
    rows = [np.array([(float(S(y0)), t1)]), np.stack([S(np.linspace(y0, -2.60, 8)), np.full(8, t1)], 1)[1:], np.array([(float(S(-2.64)), t2), (float(R_(.84)), t2), (rb, t2 + .012), (rb, .672), (float(S(-2.62)), .672), (float(S(-2.435)), .664), (float(S(-2.425)), .505), (float(S(-2.12)), .455)])]
    ar = arch(4, 182, 22, -ax)
    edge = np.concatenate([*rows, np.stack([S(circle(-ax, zw, Ra, 40, 182, 4)[:, 0]), circle(-ax, zw, Ra, 40, 182, 4)[:, 1]], 1), np.array([(float(S(y0)), .425)])])
    bed = Polygon(edge)
    bed = bed if bed.is_valid else bed.buffer(0)
    panel(m, side_top, bed.difference(Polygon(ring(tl))), 'paint', (.09, .038), feats=ridge(-1.06, -2.62)[:4])
    # Cap on the rail and the inside of the bed.
    cap = Polygon(ring([(float(S(y0 - .004)), t1 - .044), *[(float(S(y)), t1 - .044) for y in np.linspace(y0, -2.45, 6)[1:]], (float(S(-2.595)), t1 - .044, .020), (float(S(-2.595)), t1 + .010), *[(float(S(y)), t1 + .010) for y in np.linspace(-2.45, y0, 6)]]))
    panel(m, side_top, cap, 'plastic', (.2, .03), FINE, drop=-.004, line=False)
    load_bed(m, .765, y0 - .018, -2.712, .735, zt, ax, dict(w=.225, l=.92, h=.985))
    tailgate(m, sk, side_top, bflat, rb, e, zt, .660)
    tail_lamp(m, sk, Polygon(ring(tl)))
    rear_bumper(m, sk, .470, .650, out=.055, y_side=-2.440, x_plate=.33)
    number_plate(m, (0, float(sk(np.array([[e, .585]]))[0, 1]) - .052, .575), back=True)

    # ---- trim
    for y in (ax, -ax):
        panel(m, sk, arch_ring(y, zw, Ra - .004, Ra + .044, sk, -4 if y > 0 else 6, 184), 'plastic', (.09, .05), LIP, drop=-.013, line=False)
    a = np.linspace(.99, -1.04, 9)
    prof = ring([(-.062, -.020, .012), (.062, -.020, .012), (.062, .020, .012), (-.062, .020, .012)])
    p = sk(np.stack([S(a), np.full(9, .42)], 1))
    P, T = sweep(np.stack([p[:, 0] + .030, a, np.full(9, .362)], 1), prof)
    solid(m, P, T, 'plastic', 'body', (0, 1), 50, True)
    P, T = sweep(np.stack([p[:, 0] + .036, a, np.full(9, .3835)], 1), ring([(-.040, -.003), (.040, -.003), (.040, .0025), (-.040, .0025)]))
    solid(m, P, T, 'satin', 'body', (0,), 50, True)
    m.left = DOOR
    door_mirror(m, (1.030, .610, 1.262), arm=(.845, .628, 1.185))
    handle(m, sk, .040, .955)
    lock_at(m, sk, .040 - .122, .955)
    m.left = {}
    handle(m, sk, -.827, .968)
    r = lambda y: np.array([.560, y, float(roof(np.array([.56]), np.array([y]))[0])])
    rail = np.array([r(.20) + [0, .03, .000], r(.16) + [0, 0, .022], r(.05) + [0, 0, .036], *[r(y) + [0, 0, .040] for y in np.linspace(-.1, -.66, 6)], r(-.79) + [0, 0, .034], r(-.85) + [0, 0, .016], r(-.88) + [0, -.01, -.004]])
    rail = path3(rail, 26)
    P, T = sweep(rail, ring([(-.013, -.012, .008), (.013, -.012, .008), (.013, .012, .008), (-.013, .012, .008)]))
    solid(m, P, T, 'satin', 'body', (0, 1), 50, True)
    solid(m, *tube([(.0, -.80, 1.822), (.0, -.92, 1.965)], .0032, 6), 'rubber', 'body', (0,), 60)
    box(m, (.05, .09, .022), .010, 'plastic', lods=(0,), k=3, at=pose((0, -.80, 1.822)))
    # Filler flap on the left.
    q = np.array(ring([(float(S(-2.10)), .985, .02), (float(S(-2.10)), 1.125, .02), (float(S(-2.25)), 1.125, .02), (float(S(-2.25)), .985, .02)]))
    stripe(m, sk, np.vstack([q, q[:1]]), 'gap', .0035, .0006, mirror='L', occ=.15)

    # ---- below and inside
    black_core(m, sk, 2.04, -2.60, [(ax, zw, .50), (-ax, zw, .50)], lambda y: np.where(y > .8, hood(.90, np.maximum(y, .9)) - .075, 1.145), (.40, 1.035), .625, way=Sz(front))
    m.into = dict(body='cabin')
    cabin(m, floor=.50, dash_y=.86, wheel_x=-.37, seats=[(.08, (-.37, .37)), (-.49, (-.44, 0, .44))], roof=roof, belt=ZB)
    inner_sides(m, sk, (-.95, -.10), .50, ZB)
    m.left = DOOR
    inner_sides(m, sk, (-.10, .84), .50, ZB)
    m.left = {}
    lining(m, cab)
    m.into = {}
    for y in (ax, -ax):
        arch_liner(m, y, zw, Ra + .035, .52 if y > 0 else .575, .905)
    rails(m, -2.70, 2.25, .44, .47)
    axle(m, -ax, zw, .70)
    axle(m, ax, zw, .70, False)
    box(m, (.62, .85, .16), .03, 'under', lods=(0, 1), k=2, occ=.5, at=pose((0, 1.55, .42)))
    box(m, (.34, 1.1, .20), .04, 'under', lods=(0,), k=2, occ=.5, at=pose((-.62, -.30, .45)))
    box(m, (1.50, 2.0, .03), .01, 'under', lods=(0, 1, 2), k=1, occ=.35, at=pose((0, -.10, .475)))
    box(m, (1.50, 1.62, .02), .008, 'under', lods=(0, 1, 2), k=1, occ=.35, at=pose((0, -1.92, .715)))
    exhaust(m, [(.25, .5, .42), (.25, -.9, .42), (.32, -1.2, .52), (.34, -1.9, .54), (.40, -2.3, .46), (.52, -2.74, .43)])

    # ---- wheels
    tyre(m, Rt, .262, .226, 38, True)
    rim_alloy(m, .226, .262, 6)
    x = .800
    meta = dict(name='pickup', length=5.34, width=1.90, height=1.83, wheelbase=2 * ax, wheel=dict(r=Rt, rim=.226, w=.262, x=x, z=zw, front=ax, rear=-ax), arch=Ra, wipe=[[-.655, .0, .05, .67], [.025, .0, .05, .58]],
                # Solids for bullets and people: x0, x1, y0, y1, z0, z1. The first one is the engine cover.
                engine=[-.80, .80, 1.05, 2.45, .62, 1.17], solids=[[-.93, .93, 1.05, 2.45, .30, .62], [-.93, .93, -1.08, 1.05, .36, 1.17], [-.72, .72, -1.06, .62, 1.17, 1.82], [-.93, .93, -2.79, -1.08, .42, 1.24]],
                vent=[0, 1.95, 1.17],
                # The left front door turns about an upright line, forwards when it opens.
                door=dict(hinge=[-.858, .830], open=64))
    # What the inside is built on, see cockpit.py.
    m.env = dict(sk=sk, cab=cab, roof=roof, belt=ZB, split=-.100, doors=(Sz(front), Sz(rear)), upper=upper, whole=dl, window=Polygon(win), screen=pane, clear=clear, yc=yc,
                 panes=panes)
    return m, meta


# ================================================================ pieces used by several bodies
def _inset(r, d):
    """Window outline moved inwards, but not at the middle plane."""
    q = Polygon(r)
    full = unary_union([q, Polygon(np.asarray(r) * [-1, 1])]).buffer(1e-6)
    return full.buffer(-d).intersection(Polygon([(0, -9), (9, -9), (9, 9), (0, 9)]))


def lock_at(m, sk, y, z):
    q, qn, _ = lift(sk, np.array([[float(sk.S(y)), z]]))
    q, qn = q[0], qn[0]
    P, T = lathe([(-.004, .0105), (.0015, .0105), (.0030, .0085), (.0020, .0001)], 18)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P * [1, 1, 1], T[:, ::-1] if f[:, 0].sum() < 0 else T, 'chrome', 'body', (0,), 40, 'L', at=pose(q, ry=np.degrees(np.arctan2(-qn[2], qn[0]))))


def glass_and_frames(m, sk, cab, door_line, panes, split, zb):
    """Black window frames of the doors, seals and side glass."""
    S = lambda p: np.stack([sk.S(p[:, 0]), p[:, 1]], 1)
    outer = np.vstack([door_line, [(door_line[-1][0], zb - .008), (door_line[0][0] + .012, zb - .008)]])
    whole = Polygon(S(_dense(outer, .12)))
    holes = {k: Polygon(S(_dense(ring(v), .12))) for k, v in panes.items()}
    lo, hi = float(sk.S(9)), float(sk.S(split))
    front = whole.intersection(Polygon([(lo - 1, 0), (hi, 0), (hi, 3), (lo - 1, 3)]))
    rear = whole.intersection(Polygon([(hi, 0), (hi + 9, 0), (hi + 9, 3), (hi, 3)]))
    for part, k, left in ((front, 'front', DOOR), (rear, 'rear', {})):
        if part.is_empty:
            continue
        h = holes.get(k)
        m.left = left
        panel(m, sk, part.difference(h) if h is not None else part, 'gloss', (.09, .07), RIM, line=False)
        m.into = dict(body='cabin')
        panel(m, sk, part.difference(h) if h is not None else part, 'skin2', (.15, .12), None, lods=(0, 1), flip=True, drop=-.034, line=False, occ=.8)
        m.into = {}
        if h is not None:
            panel(m, sk, h.buffer(.001).difference(h.buffer(-.009)), 'rubber', (.12, .05), None, lods=(0, 1), drop=.0035, line=False, occ=.7)
            # The panes in front are hardly tinted, the driver looks through them.
            panel(m, sk, h.buffer(-.002), 'pane' if k == 'front' else 'glass', (.16, .12), None, group='glass', drop=.006, line=False)
    # Strip along the lower edge of the windows.
    for a, b, left in ((door_line[0][0] - .01, split + .003, DOOR), (split - .003, door_line[-1][0] + .004, {})):
        y = np.linspace(a, b, 8)
        s = Polygon(np.concatenate([np.stack([sk.S(y), np.full(8, zb - .015)], 1), np.stack([sk.S(y[::-1]), np.full(8, zb + .018)], 1)]))
        m.left = left
        panel(m, sk, s, 'rubber', (.16, .02), FINE, drop=-.004, lods=(0, 1), line=False)
    m.left = {}
    return front


def door_depth(zb):
    """Thickness of a door: thin round the window, thick below it."""
    return lambda z: .036 + .040 * smooth(zb + .030, zb - .045, z)


def door_way(m, sk, outline, zb):
    """Edges of the left front door and the frame in the body that it closes against. outline: the door in the drawing of the skin."""
    d = door_depth(zb)
    m.left = DOOR
    band(m, sk, outline, [(.0020, .012, .5), (.0030, .030, .5), (.0045, d, .5)], 'paint', mirror='L')
    m.left = {}
    way = lambda e: lambda z: d(z) + e
    band(m, sk, outline.buffer(.0045), [(.0, .012, .5), (.0, way(.008), .45), (.030, way(.010), .5)], 'paint', mirror='L', hard=False)
    # Rubber seal on the flange.
    for g in polys(outline.buffer(-.012)):
        r = _ring_at(g, (.05, .04))
        P, n, _ = lift(sk, r)
        p, t = sweep(P - n * (d(P[:, 2]) + .006)[:, None], np.array([(-.007, 0), (-.005, .006), (0, .0085), (.005, .006), (.007, 0)]) * [1, 1], up=n, loop=True)
        solid(m, p, t, 'rubber', 'body', (0,), 70, 'L', .6)


def _ring_at(q, step):
    from carkit import _densify
    return _densify(np.asarray(shapely.geometry.polygon.orient(q, 1.0).exterior.coords)[:-1], step)


def _dense(r, step):
    from carkit import _densify
    return _densify(np.asarray(r, float), (step, step))


def screen_glass(m, cab, zs, sill=.024, edge=.012, band=.028):
    """Windscreen with its black printed border and the mirror behind it. Detail coordinates: place on the glass in metres, for the wiped arcs."""
    x1 = float(cab.ws(zs[1] - cab.sag(cab.ws(zs[1])))) - edge
    z = np.linspace(zs[0], zs[1] - float(cab.sag(x1)), 9)
    w = cab.ws(z) - edge
    x = np.linspace(x1, 0, 8)[1:]
    q = np.concatenate([[(0, zs[0])], np.stack([w, z], 1)])
    q = Polygon(ring([(q[0][0], q[0][1]), (q[1][0], q[1][1], .03), *[(a, b) for a, b in q[2:-1]], (q[-1][0], q[-1][1], .035), *[(a, b) for a, b in zip(x, zs[1] - cab.sag(x))]]))
    uv = lambda a, p: np.stack([p[:, 0], (a[:, 1] - zs[0]) * 1.30], 1)
    panel(m, cab.S, q, 'screen', (.14, .09), None, mid=0.0, group='glass', flip=True, uv=uv, drop=.002, line=False)
    r = np.asarray(q.exterior.coords)[:-1]
    full = unary_union([q, Polygon(r * [-1, 1])]).buffer(1e-6)
    clear = full.buffer(-band).intersection(Polygon([(0, 0), (9, 0), (9, 9), (0, 9)]))
    panel(m, cab.S, q.difference(clear), 'gap', (.10, .06), None, mid=0.0, flip=True, drop=.0045, line=False)
    # Rear mirror and the sensor box above it.
    p, n, _ = lift(cab.S, np.array([[.0, zs[1] - .115]]))
    n = n[0] * -1 if n[0][1] > 0 else n[0]
    m.into = dict(body='cabin')
    box(m, (.255, .032, .070), .015, 'trim', lods=(0, 1), k=3, at=pose(p[0] + n * .085, rx=6, rz=8))
    box(m, (.12, .03, .10), .012, 'trim', lods=(0,), k=2, at=pose(p[0] + n * .022 + [0, -.03, .045], rx=48))
    m.into = {}
    return q, clear


def cowling(m, cab, hood_edge, z):
    """Black plastic between bonnet and windscreen."""
    x = np.linspace(-1, 1, 21)
    a = hood_edge(x * .775)
    b = cab.S(np.stack([np.abs(x) * .765, np.full(21, z + .012)], 1))
    b[:, 0] = x * .760
    rows = [a + [0, .016, -.030], a + [0, -.006, -.018], a * .5 + b * .5 + [0, 0, -.022], b + [0, .012, -.004], b + [0, -.012, .006]]
    P, T = loft(rows, False)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if f[:, 2].sum() < 0 else T, 'plastic', 'body', (0, 1), 50, occ=.75)


def pillar_foot(m, cab, sheet, foot):
    """Black corner piece between the foot of the front pillar and the wing."""
    t = np.linspace(0, 1, 9)
    a = cab.frame(np.stack([np.full(9, .004), 1 - t], 1))
    q = np.stack([np.interp(t, np.linspace(0, 1, len(foot)), foot[:, i]) for i in (0, 1)], 1)
    b, n, _ = lift(sheet, q)
    out = b - a
    P, T = loft([a - n * .001, a * .5 + b * .5 - n * 0, b - n * .008], False)
    c = P[T].mean(1)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if f[:, 0].sum() + f[:, 2].sum() < 0 else T, 'plastic', 'body', (0, 1), 50, True, .6)


def wipers(m, cab, z):
    for x0, x1, foot in ((-.625, .015, -.655), (.055, .605, .025)):
        t = np.array([x0, x1])
        zz = np.array([z + .040, z + .052])
        p, n, _ = lift(lambda q: np.stack([q[:, 0], cab.screen(np.abs(q[:, 0]), q[:, 1]), q[:, 1]], 1), np.stack([t, zz], 1))
        n = np.where((n[:, 1:2] < 0), -n, n)
        nn = n.mean(0)
        line = np.stack([np.linspace(x0, x1, 8), np.linspace(zz[0], zz[1], 8)], 1)
        q = np.stack([line[:, 0], cab.screen(np.abs(line[:, 0]), line[:, 1]), line[:, 1]], 1)
        P, T = sweep(q + nn * .011, np.array([(-.5, 0), (.5, 0), (.30, .55), (0, 1.0), (-.30, .55)]) * [.014, .015], up=nn)
        solid(m, P, T, 'plastic', 'body', (0, 1), 40)
        P, T = sweep(q + nn * .003, np.array([(-.5, 0), (.5, 0), (.3, 1), (-.3, 1)]) * [.007, .009], up=nn)
        solid(m, P, T, 'rubber', 'body', (0,), 40)
        f = np.array([foot, float(cab.screen(np.array([abs(foot)]), np.array([z]))[0]) + .050, z + .012])
        wiper_arm(m, f, q[4] + nn * .020, nn)


def front_grille(m, sk, outline, bars, depth, mat='gloss', frame='satin'):
    """Opening with a frame, bars standing in front of a mesh."""
    r = ring(outline)
    q = Polygon(r)
    inner = _inset(r, .022)
    panel(m, sk, q.difference(inner), mat, (.09, .03), LIP, mid=0.0, drop=-.004, line=False)
    line = inner.difference(_inset(r, .027))
    panel(m, sk, line, frame, (.09, .03), None, mid=0.0, drop=-.002, lods=(0,), line=False)
    panel(m, sk, q, 'mesh', (.10, .06), None, mid=0.0, drop=depth, uv=lambda a, p: p[:, [0, 2]], line=False)
    for z, h in bars:
        b = Polygon([(0, z - h / 2), (9, z - h / 2), (9, z + h / 2), (0, z + h / 2)]).intersection(inner.buffer(.004))
        b = b.intersection(Polygon([(0, 0), (9, 0), (9, 9), (0, 9)]))
        panel(m, sk, b, mat, (.10, .02), LIP, mid=0.0, drop=.010, line=False)
        c = Polygon([(0, z - .002), (9, z - .002), (9, z + .0045), (0, z + .0045)]).intersection(inner)
        panel(m, sk, c, frame, (.10, .02), None, mid=0.0, drop=.0085, lods=(0,), line=False)


def headlamp(m, sk, shape, spots, drl, depth=.075):
    """Clear cover over a dark pocket with two projectors, a light strip and an orange corner."""
    housing(m, sk, shape, depth, mat='trim', inner='trim')
    panel(m, sk, shape.buffer(-.002), 'lens', (.06, .03), FINE, group='glass', drop=.0015, lods=(0, 1, 2), line=False)
    b = shape.bounds
    edge = shape.buffer(-.010)
    # Strip along the lower edge that turns up at the outer end.
    low = edge.difference(shapely.affinity.translate(edge, 0, .013)).intersection(Polygon([(b[0], 0), (b[2] - .05, 0), (b[2] - .05, 3), (b[0], 3)]))
    panel(m, sk, low, 'led', (.05, .01), ((.0016, 0, 0, 1), (.0003, .0012, 60, 1), (0, .020, 90, .8)), drop=.016, lods=(0, 1), line=False)
    end = edge.intersection(Polygon([(b[2] - .115, 0), (b[2] - .030, 0), (b[2] - .030, 3), (b[2] - .115, 3)])).buffer(-.006)
    panel(m, sk, end, 'amber', (.03, .02), ((.0016, 0, 0, 1), (.0003, .0012, 60, 1), (0, .020, 90, .6)), drop=.022, lods=(0, 1), line=False)
    for x, z, r in spots:
        p, n, _ = lift(sk, np.array([[float(sk.F(x)), z]]))
        projector(m, p[0] - n[0] * .030, r, (n[0][0] * .25, 1, 0))
    # Shelf between the lamps.
    mid = edge.intersection(Polygon([(float(sk.F(spots[0][0] - .06)), spots[0][1] - .004), (b[2] - .10, spots[0][1] - .004), (b[2] - .10, spots[0][1] + .004), (float(sk.F(spots[0][0] - .06)), spots[0][1] + .004)]))
    panel(m, sk, mid, 'gloss', (.05, .02), LIP, drop=.040, lods=(0,), line=False)


def tail_lamp(m, sk, shape, depth=.045):
    housing(m, sk, shape, depth, mat='redin', inner='redin')
    panel(m, sk, shape.buffer(-.002), 'red', (.05, .05), FINE, group='glass', drop=.0015, line=False)
    e = shape.buffer(-.014)
    b = e.bounds
    h = b[3] - b[1]
    c = e.difference(e.buffer(-.012)).intersection(Polygon([(b[0], b[1] + h * .48), (b[2], b[1] + h * .48), (b[2], b[3]), (b[0], b[3])]))
    panel(m, sk, c, 'led', (.05, .03), ((.0016, 0, 0, 1), (.0003, .0012, 60, 1), (0, .015, 90, .8)), drop=.014, lods=(0, 1), line=False)
    for a, k, mat in ((.27, .17, 'amber'), (.05, .18, 'bulb')):
        q = e.intersection(Polygon([(b[0], b[1] + h * a), (b[2], b[1] + h * a), (b[2], b[1] + h * (a + k)), (b[0], b[1] + h * (a + k))])).buffer(-.006)
        panel(m, sk, q, mat, (.05, .03), ((.0016, 0, 0, 1), (.0003, .0012, 60, 1), (0, .015, 90, .7)), drop=.020, lods=(0, 1), line=False)


def load_bed(m, x, y0, y1, z0, z1, ax, house):
    """Inside of an open bed: ribbed floor, walls, wheel boxes."""
    n = 9
    pr = []
    w = 2 * x / n
    for i in range(n):
        c = -x + w * i
        pr += [(c + w * .10, z0 + .014), (c + w * .52, z0 + .014), (c + w * .60, z0), (c + w * .98, z0)]
    pr = [(-x, z0 + .0)] + pr + [(x, z0)]
    a = np.array(pr)
    rows = [np.stack([a[:, 0], np.full(len(a), y), a[:, 1]], 1) for y in np.linspace(y0, y1, 5)]
    P, T = loft(rows, False)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if f[:, 2].sum() < 0 else T, 'liner', 'body', (0, 1), 25, occ=.75)
    box(m, (2 * x, y0 - y1, .02), .004, 'liner', lods=(2,), k=1, at=pose((0, (y0 + y1) / 2, z0)))
    for (c, size) in (((x + .006, (y0 + y1) / 2, (z0 + z1) / 2 - .012), (.014, y0 - y1, z1 - z0 - .022)),):
        P, T = rbox(size, .004, 1)
        solid(m, P, T, 'liner', 'body', (0, 1, 2), 40, True, at=pose(c), occ=.8)
        for y in np.linspace(y0 - .16, y1 + .14, 6):
            if abs(y + ax) < house['l'] / 2 + .03:
                continue
            box(m, (.012, .10, z1 - z0 - .10), .005, 'liner', lods=(0,), k=1, mirror=True, at=pose((x - .004, y, c[2])), occ=.8)
    box(m, (2 * x + .02, .016, z1 - z0 - .012), .004, 'liner', lods=(0, 1, 2), k=1, at=pose((0, y0 - .004, (z0 + z1) / 2 - .008)), occ=.8)
    box(m, (house['w'], house['l'], house['h'] - z0 + .06), .05, 'liner', lods=(0, 1), k=4, mirror=True, at=pose((x - house['w'] / 2 + .01, -ax, (house['h'] + z0 - .06) / 2)), occ=.85)
    P, T = rbox((.10, .10, z1 - z0), .012, 2)
    solid(m, P, T, 'liner', 'body', (0, 1), 50, True, at=pose((x - .040, y1 + .052, (z0 + z1) / 2 - .006)), occ=.8)
    # Rings for ropes.
    for y in (y0 - .20, y1 + .20):
        t = np.linspace(0, 2 * np.pi, 12, endpoint=False)
        w_ = np.linspace(0, 2 * np.pi, 6, endpoint=False)
        P, T = sweep(np.stack([np.full(12, x - .016), y + np.cos(t) * .022, z1 - .09 + np.sin(t) * .022], 1), np.stack([np.cos(w_), np.sin(w_)], 1) * .0042, up=(1, 0, 0), loop=True)
        solid(m, P, T, 'steel', 'body', (0,), 60, True)


def tailgate(m, sk, fn, flat, s0, s1, zt, z0):
    """Rear flap: pressed outer sheet, thick upper edge, inside, handle and camera."""
    t1 = float(flat(np.array([s1]))[0]) + .046
    q = Polygon([(s0, z0 + .012), (s0, t1), (s1, t1), (s1, z0 + .012)])
    e = np.linspace(s0 - .02, s1 + .02, 14)
    rows = [np.stack([e, np.full(14, z)], 1) for z in (.758, .772, .786, .962, .978, .994)]
    panel(m, fn, q, 'paint', (.10, .05), mid=s1, feats=rows)
    y = float(sk(np.array([[s1, 1.0]]))[0, 1])
    box(m, (1.525, .012, zt - z0 - .05), .004, 'liner', lods=(0, 1, 2), k=1, at=pose((0, y + .068, (zt + z0) / 2 + .0)), occ=.8)
    for x in (-.45, 0, .45):
        box(m, (.32, .012, .36), .005, 'liner', lods=(0,), k=1, at=pose((x, y + .075, (zt + z0) / 2)), occ=.8)
    box(m, (.270, .030, .078), .012, 'plastic', lods=(0, 1), k=3, at=pose((0, y - .001, 1.120)))
    box(m, (.190, .012, .034), .005, 'trim', lods=(0,), k=2, at=pose((0, y - .014, 1.108)), occ=.4)
    P, T = lathe([(0, .0001), (.006, .010), (.010, .011), (.013, .008), (.0135, .0001)], 14, 'y')
    solid(m, P * [1, -1, 1], outside(P * [1, -1, 1], T), 'bulb', 'body', (0,), 50, at=pose((.105, y - .012, 1.120)))


def rear_bumper(m, sk, z0, z1, out, y_side, x_plate, mat='plastic'):
    """Step bumper that follows the rear outline."""
    e = sk.end

    def shell(q):
        c, n = sk.base(q[:, 0])
        k = smooth(float(sk.S(y_side)), float(sk.S(y_side - .22)), q[:, 0])
        o = out * k - .006
        z = q[:, 1]
        o = o - .030 * smooth(z0 + .07, z0 - .01, z)
        return np.stack([c[:, 0] + n[:, 0] * o, c[:, 1] + n[:, 1] * o, z], 1)
    shell.flip = True
    s = np.concatenate([sk.S(np.linspace(y_side, sk.tab[1][:, 1].min() + .10, 5)), sk.R(np.linspace(.86, 0, 9))])
    s[-1] = e
    lo = np.stack([s, np.full(len(s), z0)], 1)
    hi = np.stack([s, np.full(len(s), z1)], 1)
    # Lower in the middle for the plate.
    dip = smooth(.52, .40, np.interp(s, sk.tab[0], sk.tab[1][:, 0])) * (s > float(sk.S(-2.6)))
    lo[:, 1] += .0 * dip
    q = Polygon(np.concatenate([lo, hi[::-1]]))
    pl = Polygon([(float(sk.R(x_plate)), .510), (e, .510), (e, .642), (float(sk.R(x_plate)), .642)])
    panel(m, shell, q.difference(pl), mat, (.10, .05), LIP, mid=e, line=False)
    panel(m, shell, pl.buffer(.004), mat, (.2, .1), None, mid=e, drop=.045, line=False, occ=.6)
    # Top of the step with a rough pad.
    a = shell(np.stack([s, np.full(len(s), z1 - .002)], 1))
    c, n = sk.base(s)
    b = np.stack([c[:, 0] - n[:, 0] * .02, c[:, 1] - n[:, 1] * .02, np.full(len(s), z1)], 1)
    P, T = loft([a, a + [0, 0, .004] - np.column_stack([n, 0 * s]) * .006, b + [0, 0, .004]], False)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if f[:, 2].sum() < 0 else T, mat, 'body', (0, 1), 50, True)
    P, T = lathe([(0, .0001), (0, .018), (.060, .018), (.064, .024), (.10, .025), (.112, .016), (.114, .0001)], 18, 'z')
    solid(m, P, outside(P, T), 'steel', 'body', (0,), 45, at=pose((0, a[-1, 1] - .035, z0 - .035)))
    box(m, (.07, .16, .05), .008, 'under', lods=(0, 1), k=1, at=pose((0, a[-1, 1] + .02, z0 - .030)))


def black_core(m, sk, y0, y1, arches, top, front, rear, floor=.44, way=None):
    """Dark sheet behind all gaps, so that nothing shines through. top: height over the length, front: heights at the front, rear: lower edge at the back.
    way: opening on the left side behind a door that can be opened."""
    y = np.linspace(y0, y1, 26)
    cut = [Polygon(np.stack([sk.S(c[:, 0]), c[:, 1]], 1)) for c in (circle(a, z, r, 24) for a, z, r in arches)]
    q = Polygon(np.concatenate([np.stack([sk.S(y), np.full(26, floor)], 1), np.stack([sk.S(y[::-1]), top(y[::-1])], 1)])).difference(unary_union(cut))
    panel(m, sk, q, 'gap', (.14, .07), None, lods=(0,), drop=.026, line=False, occ=.05, mirror=way is None)
    if way is not None:
        panel(m, sk, q.difference(way.buffer(.02)).difference(Polygon([(way.bounds[0], 1.0), (way.bounds[2], 1.0), (way.bounds[2], 2), (way.bounds[0], 2)])), 'gap', (.14, .07), None, lods=(0,), drop=.026, line=False, occ=.05, mirror='L')
    s0 = float(sk.S(y0))
    f = Polygon([(0, front[0]), (s0, front[0]), (s0, front[1]), (0, front[1])])
    panel(m, sk, f, 'gap', (.12, .1), None, mid=0.0, drop=.095, line=False, occ=.05)
    s1, e = float(sk.S(y1)), sk.end
    r = Polygon([(s1, rear - .06), (e, rear - .06), (e, rear + .12), (s1, rear + .12)])
    panel(m, sk, r, 'gap', (.12, .1), None, mid=e, drop=.045, line=False, occ=.05)


def cabin(m, floor, dash_y, wheel_x, seats, roof, belt):
    """Seats, dashboard, wheel, consoles and lining, seen through the glass."""
    for y, xs in seats:
        for x in xs:
            seat(m, x, y, floor, .50 if len(xs) < 3 else .44, lean=17 if len(xs) < 3 else 12)
    x = np.linspace(-1, 1, 15)
    # Cross-section of the dashboard: from the glass back to the front passenger, then down.
    sec = [(dash_y + .22, belt - .035), (dash_y + .02, belt + .005), (dash_y - .12, belt + .010), (dash_y - .205, belt - .015), (dash_y - .225, belt - .07), (dash_y - .19, belt - .20), (dash_y - .13, belt - .34), (dash_y + .05, floor + .12)]
    rows = []
    for a, b in sec:
        bow = .05 * x ** 2
        rows.append(np.stack([x * .72, a - bow * .4 + 0 * x, np.full(15, b)], 1))
    P, T = loft(rows, False)
    c = P[T].mean(1) - [0, dash_y + .1, floor + .3]
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if (f * c).sum() < 0 else T, 'trim', 'body', (0, 1), 50, occ=.8)
    box(m, (.34, .14, .06), .022, 'trim', lods=(0,), k=3, at=pose((wheel_x, dash_y - .13, belt + .032), rx=-8))
    box(m, (.235, .016, .135), .006, 'gloss', lods=(0, 1), k=2, at=pose((0, dash_y - .215, belt + .045), rx=-10))
    for sx in (-.60, -.085, .085, .60):
        box(m, (.10, .012, .055), .005, 'gloss', lods=(0,), k=2, at=pose((sx, dash_y - .226, belt - .055 - (.05 if abs(sx) < .2 else 0)), rx=-8))
    steering(m, (wheel_x, dash_y - .33, belt - .045), .186, -26)
    solid(m, *tube([(wheel_x, dash_y - .32, belt - .055), (wheel_x, dash_y - .16, belt - .12)], .032, 10), 'trim', 'body', (0,), 50)
    box(m, (.20, .86, .30), .03, 'trim', lods=(0, 1), k=3, at=pose((0, dash_y - .62, floor + .15)))
    solid(m, *tube([(0, dash_y - .46, floor + .28), (0, dash_y - .48, floor + .40)], .010, 8), 'chrome', 'body', (0,), 50)
    box(m, (.045, .055, .07), .020, 'trim', lods=(0,), k=3, at=pose((0, dash_y - .48, floor + .425)))


def inner_sides(m, sk, ys, z0, zb):
    """Door lining and the light lining of pillars and roof seen from inside."""
    y = np.linspace(ys[0], ys[1], 10)
    q = Polygon(np.concatenate([np.stack([sk.S(y), np.full(10, z0 - .02)], 1), np.stack([sk.S(y[::-1]), np.full(10, zb + .004)], 1)]))
    panel(m, lambda a: sk(a) - np.array([.085, 0, 0]) * np.clip((zb + .05 - a[:, 1:2]) / .06, .35, 1), q, 'trim', (.2, .12), None, lods=(0, 1), line=False, occ=.8)
    # Top of the door behind the glass.
    a = sk(np.stack([sk.S(y), np.full(10, zb - .002)], 1))
    P, T = loft([a - [.012, 0, 0], a - [.060, 0, .002]], False)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    solid(m, P, T[:, ::-1] if f[:, 2].sum() < 0 else T, 'trim', 'body', (0, 1), 50, True)


def lining(m, cab):
    """Inside of roof and frame."""
    n = len(cab.nodes)
    w = cab.nodes
    q = Polygon(np.concatenate([np.stack([w, np.zeros(n)], 1), np.stack([w[::-1], np.ones(n)], 1)]))
    panel(m, cab.frame, q, 'skin2', (1.02 / (n - 1), .5), None, lods=(0, 1), flip=not cab._flip(), drop=-.030, line=False, occ=.8, coarse=((2.05 / (n - 1), .5), (1, 1)))
    q = Polygon([(0, cab.y1), (cab.x_r, cab.y1), (cab.x_r, cab.y0), (0, cab.y0)])
    panel(m, cab.Rf, q, 'skin2', (.2, .25), None, mid=0.0, lods=(0, 1), drop=-.045, line=False, occ=.8, flip=True)


# ================================================================ output
def finish(name):
    t = time.time()
    m, meta = globals()[name]()
    assert not m.into and not m.left
    print(name, 'shape', round(time.time() - t, 1), 's', flush=True)
    a = {}
    for (g, l) in sorted(m.parts):
        q = m.get(g, l)
        a[f'{g}{l}'] = q
        print(f'  {g}{l}: {len(q["p"])} vertices, {len(q["t"])} triangles', flush=True)
    np.savez_compressed(f'{OUT}/{name}_raw.npz', **{f'{k}_{j}': v for k, q in a.items() for j, v in q.items()})
    json.dump(meta, open(f'{OUT}/{name}.json', 'w'))
    q = a['body0']
    c = np.bincount(q['m'][q['t'][:, 0]], minlength=len(MATS))
    print('  by material', {k: int(v) for k, v in zip(MATS, c) if v > 1500}, flush=True)
    print(name, 'done', round(time.time() - t, 1), 's', flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:]:
        finish(n)
