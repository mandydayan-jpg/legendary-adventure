"""Equipment of the fighters on the resting body: helmet with its cloth cover, vest, pouches, pads and what the irregular fighters wear.
Generic shapes: no makes, no emblems, no lettering. usage: python equip.py net (cloth cover of the helmet, cached)"""
import itertools
import os
import sys
import numpy as np
from body import IX, SKIN, Body
from dress import OUT, drape, edges, figure
from gear import Piece, Wrap, even, fixed, inset, polygon, ribbon, rounded, slab, tube

# ---------------------------------------------------------------- head
TOP, MID = 1.836, (0.0, -.046)


def brim(t):
    """Height of the rim of the helmet and its distance from the middle, by the angle from the front."""
    a = np.abs((t + np.pi) % (2 * np.pi) - np.pi)
    y = np.interp(a, np.radians([0, 35, 62, 88, 112, 140, 180]), [1.7270, 1.7255, 1.7050, 1.6720, 1.6640, 1.6560, 1.6520])
    x, z = np.sin(a), np.cos(a)
    r = 1 / np.sqrt((x / .1235) ** 2 + (z / .1470) ** 2)
    ear = .0055 * np.exp(-((a - np.radians(97)) / .30) ** 2)
    return y, r + ear


def shell(n=72, rings=20, grow=0.0):
    t = np.arange(n) / n * 2 * np.pi
    y, r = brim(t)
    # Corners of the rim are rounded off.
    from scipy.ndimage import gaussian_filter1d
    y = gaussian_filter1d(y, n / 72 * 1.5, mode='wrap')
    u = np.linspace(.02, 1, rings)
    P = np.zeros((rings, n, 3))
    for i, q in enumerate(u):
        a = q * np.pi / 2
        s, c = np.sin(a) ** .80, np.cos(a) ** .84
        R = (r + grow) * s
        P[i] = np.stack([MID[0] - np.sin(t) * R, y + (TOP + grow - y) * c, MID[1] - np.cos(t) * R], 1)
    return t, P


def sheets(P, kind, name, uv=None, closed=True):
    """Grid of points as a piece. uv in metres: rings unrolled around the top unless given."""
    n, m = P.shape[:2]
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m if closed else m - 1), indexing='ij')
    k = (j + 1) % m
    f = np.stack([i * m + j, i * m + k, (i + 1) * m + k, (i + 1) * m + j], -1).reshape(-1, 4)
    if uv is None:
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))]) + .004
        a = np.arange(m) / m * 2 * np.pi
        uv = np.stack([s[:, None] * np.sin(a), s[:, None] * np.cos(a)], -1)
    U = uv.reshape(-1, 2)
    e = np.repeat(np.linspace(1, 0, n)[:, None], m, 1) * .2
    l = np.concatenate([U, e.reshape(-1, 1), np.zeros((n * m, 1))], 1)
    return Piece(P.reshape(-1, 3), f, U[f], l, kind, name)


def outward(p, c):
    q = p.v[p.f]
    n = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    if ((q.mean(1) - c) * n).sum() < 0:
        p.f, p.uv = p.f[:, ::-1], p.uv[:, ::-1]
    return p


def net(frames=70, n=104, rings=40):
    """Cloth cover of the helmet: a round piece of net cloth, much wider than the helmet, gathered under its rim. It falls as it likes, a little to one side."""
    t = np.arange(n) / n * 2 * np.pi
    y, r = brim(t)
    rng = np.random.default_rng(5)
    size = .262 * (1 + .10 * np.sin(2 * t + .6) + .06 * np.sin(3 * t + 2.1) + .04 * np.sin(5 * t + 4.0))
    u = np.linspace(.015, 1, rings)
    flat = np.stack([u[:, None] * size * np.sin(t), np.zeros((rings, n)), u[:, None] * size * np.cos(t)], -1)
    # It starts as a dome that stands off the helmet and is gathered under the rim.
    P = np.zeros((rings, n, 3))
    for i, q in enumerate(u):
        a = q * np.pi * .60
        out = np.interp(q, [0, .55, .80, 1], [0, 1.42, 1.38, .985])
        h = np.interp(q, [0, .30, .60, .80], [TOP + .070, TOP + .050, TOP - .045, 1.735])
        k = np.interp(q, [.8, 1], [0, 1])
        P[i] = np.stack([-np.sin(t) * r * out, h * (1 - k) + (y + .004) * k, MID[1] - np.cos(t) * r * out], 1)
    P[:, :, 0] += -.018 * np.sin(np.pi * u)[:, None]
    P[:, :, 2] += .024 * np.sin(np.pi * u)[:, None]
    w = np.sin(np.pi * u)[:, None, None]
    P += rng.normal(0, .0035, P.shape) * w
    s = sheets(P, 'net', 'net')
    pin = np.zeros((rings, n))
    pin[-1], pin[-2] = 1, .9
    pin[0] = .02
    _, H = shell(72, 20, .001)
    o = outward(sheets(H, 'x', 'x'), np.array([0, 1.70, MID[1]]))
    hv, hf = o.v, o.f
    b = Body()
    v = drape(flat.reshape(-1, 3), P.reshape(-1, 3), s.f, pin.ravel(), [(hv, hf), (b.P[:SKIN], b.faces)], frames, None, stiff=(16, 5, 3.2), mass=.22, itself=True, friction=14)
    np.savez(f'{OUT}/net.npz', v=v, flat=flat.reshape(-1, 3)[:, [0, 2]], f=s.f, n=n, rings=rings)


# ---------------------------------------------------------------- body
def cloth(name):
    z = np.load(f'{OUT}/{name}.npz')
    return z['v'], z['f']


class Figure:
    """The dressed body that the equipment lies on."""

    def __init__(self, body, top='shirt', legs='trousers'):
        self.b = body
        t, l = cloth(top), cloth(legs)
        self.top, self.legs = t, l
        self.chest = Wrap([t, l], lambda y: (0.0, np.interp(y, [.98, 1.15, 1.35, 1.5], [-.012, -.004, .004, -.010])), .985, 1.50, 96, 288, (3.0, 5), .004, 11)
        self.back = float(np.interp(1.25, self.chest.y, self.chest.around)) / 2
        lv, lf = l
        m = (lv[lf][:, :, 0] < 0).all(1)
        k, a = body.sided('shin', 'L'), body.sided('thigh', 'L')
        c = body.sided('foot', 'L')

        def axis(y):
            q = k + (a - k) * (y - k[1]) / (a[1] - k[1]) if y > k[1] else k + (c - k) * (y - k[1]) / (c[1] - k[1])
            return q[0], q[2] + .004
        self.leg = Wrap([(lv, lf[m])], axis, .30, .88, 80, 160, (2.0, 3), .0015, 5)

    def shoulder(self, x0, x1, n=26, room=.004, a0=14, a1=166):
        """Way of a strap over the left shoulder from the chest to the back, with the directions away from the body."""
        from mathutils import Vector
        from mathutils.bvhtree import BVHTree
        from scipy.ndimage import gaussian_filter1d
        t = BVHTree.FromPolygons(self.top[0].tolist(), self.top[1].tolist())
        a = np.radians(np.linspace(a0, a1, n))
        P, N = [], []
        for i, q in enumerate(a):
            k = np.sin(q)
            o = np.array([-(x0 + (x1 - x0) * k), 1.385, -.012])
            d = np.array([0, np.sin(q), -np.cos(q)])
            far = o + d * .40
            h = t.ray_cast(Vector(far), Vector(-d), .40)
            P.append(np.array(h[0]) if h[0] is not None else o + d * .10)
            N.append(d)
        P = gaussian_filter1d(np.array(P), 1.6, axis=0, mode='nearest')
        N = np.array(N)
        return P + N * room, N


def bend(path, n=6):
    """Rounded way through points of the (y, height) plane of a piece."""
    p = np.asarray(path, float)
    out = [p[0]]
    for i in range(1, len(p) - 1):
        a, b, c = p[i - 1], p[i], p[i + 1]
        r = min(np.linalg.norm(a - b), np.linalg.norm(c - b)) * .42
        u, w = (a - b) / np.linalg.norm(a - b), (c - b) / np.linalg.norm(c - b)
        t = np.linspace(0, 1, n)[:, None]
        out += list((1 - t) ** 2 * (b + u * r) + 2 * t * (1 - t) * b + t * t * (b + w * r))
    out.append(p[-1])
    return np.array(out)


def fold(path, width, thick, kind, name='', x=0.0, fine=None):
    """Flat band over an edge: path in the (y, height) plane of the piece that it belongs to."""
    q = bend(path) if fine is None else np.asarray(path, float)
    d = np.gradient(q, axis=0)
    n = np.stack([-d[:, 1], d[:, 0]], 1)
    # Away from the inside of the bend.
    c = q.mean(0) - [0, .02]
    n *= np.sign(((q - c) * n).sum(1).mean() or 1)
    P = np.stack([np.full(len(q), x), q[:, 0], q[:, 1]], 1)
    return ribbon(P, np.stack([np.zeros(len(q)), n[:, 0], n[:, 1]], 1), width, thick, kind, name)


def pouch(w, h, d, flap=.06, kind='cordura', key='pouch', strap=.025, soft=.010, bulge=.004, buckle=True):
    """Pouch with a flap that goes over its top, a strap down the middle and a buckle. Middle of its back = origin."""
    body = slab(rounded(w, h, .012, 44), d, soft, bulge, 3, kind, key)
    out = [body]
    if flap:
        t = h / 2
        out.append(fold([(t - .012, .002), (t + .0035, .002), (t + .0035, d + .003), (t - flap, d + bulge + .002)], w + .006, .0035, kind, key + '_flap'))
    if strap:
        y0 = h / 2 - flap + .004 if flap else h / 2
        if flap:
            t = h / 2
            out.append(fold([(t + .0070, .010), (t + .0072, d + .004), (y0 - .012, d + bulge + .0052)], strap, .0016, 'webbing', key + '_pull'))
        # It follows the swell of the front.
        yy = np.linspace(y0 - .002, -h / 2 + soft + .002, 9)
        k = 1 - np.abs(yy) / (h / 2 - soft)
        out.append(fold([(a, d + bulge * (1 - (1 - max(b, 0)) ** 2) + .0010) for a, b in zip(yy, k)], strap, .0016, 'webbing', key + '_strap', fine=1))
        if buckle:
            b = slab(rounded(strap + .010, .034, .005, 28), .0065, .0022, .0008, 2, 'plastic', key + '_buckle')
            b.v += [0, y0 - .020, d + bulge + .0008]
            out.append(b)
    for p in out:
        p.key = p.name
    return out


_count = itertools.count(1)


def put(wrap, pieces, a, y, turn=0.0, h=0.0, flat=0.0):
    """Lays the pieces of one thing on the body. They keep a common number, because they move as one."""
    out, k = [wrap.lay(p, a, y, turn, h, flat) for p in pieces], next(_count)
    for p in out:
        p.one = k
    return out


def belt(F, y=1.046, w=.044, kind='webbing', name='belt'):
    a = np.linspace(0, 1, 73)[:-1] * float(np.interp(y, F.chest.y, F.chest.around))
    P = F.chest.at(a, np.full(len(a), y), .001)
    N = F.chest.at(a, np.full(len(a), y), .101) - P
    out = [ribbon(P, N, w, .004, kind, name, True)]
    b = slab(rounded(.058, .046, .006, 28), .008, .0025, .001, 2, 'plastic', 'belt_buckle')
    out += put(F.chest, [b], 0, y, h=.004)
    return out


PLATE = [(-.146, -.178), (.146, -.178), (.153, -.02), (.146, .045), (.106, .128), (.099, .178), (-.099, .178), (-.106, .128), (-.146, .045), (-.153, -.02)]


def carrier(F, thick=.030, strap=.060, side=True, kind='cordura', y=1.268):
    """Vest with a panel in front and behind, sides and padded straps over the shoulders."""
    W = F.chest
    p = slab(polygon(PLATE, .030, 72), thick, .013, .006, 5, kind, 'panel')
    out = [W.lay(p, 0, y), W.lay(p, F.back, y)]
    if side:
        q = slab(rounded(.30, .148, .012, 48), .011, .004, .001, 3, kind, 'side')
        out += [W.lay(q, .245, 1.158), W.lay(q, -.245, 1.158)]
    P, N = F.shoulder(.094, .088)
    s = ribbon(P, N, strap, .014, kind, 'shoulder', edge=.005)
    out += [s, s.mirror()]
    # Ladder lock and loose end of the strap in front.
    P2, N2 = F.shoulder(.094, .088, 40, .0185, 16, 60)
    e = ribbon(P2, N2, .025, .0016, 'webbing', 'shoulder_web')
    out += [e, e.mirror()]
    return out


def mags(F, h=.150, w=.077, d=.046, n=3, gap=.088, y=1.150, on=.030, key='mag'):
    out = []
    p = pouch(w, h, d, .062, key=key)
    for i in range(n):
        out += put(F.chest, p, (i - (n - 1) / 2) * gap, y, h=on)
    return out


def boxes(F, y=1.150, on=.030):
    """Two wide pouches for belts instead of the magazines."""
    p = pouch(.128, .165, .074, .070, key='drum', bulge=.006)
    out = []
    for a in (-.072, .072):
        out += put(F.chest, p, a, y, h=on)
    return out


def rounds40(F, y=1.135, on=.030):
    """Row of loops with 40 mm rounds over the lower half of the vest."""
    b = slab(rounded(.30, .066, .008, 44), .006, .003, .001, 2, 'cordura', 'loops')
    out = put(F.chest, [b], 0, y, h=on)
    r = slab(rounded(.042, .092, .019, 30), .040, .018, .004, 4, 'brass40', 'r40')
    r.key = 'r40'
    for i in range(6):
        out += put(F.chest, [r], (i - 2.5) * .049, y + .004, h=on + .006)
    w = np.linspace(-.152, .152, 73)
    z = .006 + .0425 * np.abs(np.cos(np.pi * (w / .049))) ** .45
    for dy in (.016, -.020):
        P = F.chest.at(w, np.full(len(w), y + dy), on + z)
        N = F.chest.at(w, np.full(len(w), y + dy), on + z + .1) - P
        s = ribbon(P, N, .020, .0022, 'webbing', 'r40_band')
        s.key = 'r40_band'
        out.append(s)
    return out


def radio(F, a, y, on=.012, mirror=False):
    """Radio in its pouch with a whip antenna, the talk button on the shoulder strap and the cable between them."""
    W = F.chest
    b = slab(rounded(.066, .150, .010, 40), .042, .009, .003, 3, 'cordura', 'radio')
    t = slab(rounded(.060, .046, .007, 36), .036, .004, .001, 2, 'plastic', 'radio_top')
    t.v += [0, .086, .003]
    out = put(W, [b, t], a, y, h=on)
    foot = W.at(np.array([a * float(np.interp(y + .108, W.y, W.around) / np.interp(y, W.y, W.around)) + .017]), np.array([y + .108]), on + .020)[0]
    P, N = F.shoulder(.094, .088, 40, .020, 18, 166)
    whip = [foot, foot + [-.004, .10, .012], foot + [-.010, .22, .020], foot + [-.020, .335, .022]]
    from scipy.interpolate import CubicSpline
    f = lambda c, n: CubicSpline(np.linspace(0, 1, len(c)), np.array(c), axis=0)(np.linspace(0, 1, n))
    q = f(whip, 14)
    out.append(tube(q, np.linspace(.0046, .0028, 14), 6, 'rubber', 'antenna'))
    ptt = P[9] + N[9] * .001
    out.append(tube(f([foot + [.028, -.012, -.004], P[34] + [.030, .012, .010], P[26] + [.030, .012, 0], P[18] + [.028, .010, 0], ptt + [.012, .020, 0], ptt], 34), .0024, 6, 'rubber', 'cable'))
    k = slab(rounded(.036, .058, .009, 32), .019, .006, .002, 2, 'plastic', 'talk')
    n, up = N[9], np.gradient(P, axis=0)[9]
    up = -up / np.linalg.norm(up) * -1
    n = n - up * (n @ up)
    n /= np.linalg.norm(n)
    r = np.cross(up, n)
    k.v = ptt + r * k.v[:, :1] + up * k.v[:, 1:2] + n * k.v[:, 2:3]
    out.append(fixed(k))
    return out


def pack(F, w=.250, h=.330, d=.085, y=1.275, on=.030, kind='cordura'):
    """Small pack on the back with a flat pocket, side straps and a grab handle."""
    W, B = F.chest, F.back
    b = slab(rounded(w, h, .045, 60), d, .030, .014, 5, kind, 'pack')
    p = slab(rounded(w * .80, h * .46, .028, 48), .030, .013, .008, 4, kind, 'pack_pocket')
    out = put(W, [b], B, y, h=on, flat=.8) + put(W, [p], B, y - h * .20, h=on + d + .012, flat=.8)
    lid = fold([(h / 2 - .02, d * .35), (h / 2 + .002, d * .55), (h / 2 - .03, d + .010), (h / 2 - .105, d + .0150)], w * .92, .0032, kind, 'pack_lid')
    out += put(W, [lid], B, y, h=on, flat=.8)
    for x in (-w * .27, w * .27):
        s = fold([(h / 2 - .004, d * .50), (h / 2 - .010, d + .008), (h * .15, d + .0190), (h * .05, d + .0190)], .020, .0016, 'webbing', 'pack_strap', x)
        out += put(W, [s], B, y, h=on, flat=.8)
    u = np.linspace(0, 1, 16)
    x = (u - .5) * .13
    g = W.at(float(np.interp(y + h / 2, W.y, W.around)) / 2 + x, np.full(16, y + h / 2 + .006), on + .012 + .034 * np.sin(np.pi * u) ** .7)
    out.append(ribbon(g, np.tile([0, 1.0, .25], (16, 1)), .024, .004, 'webbing', 'handle'))
    return out


def knee(F, hard=True):
    """Pad over the left knee with a hard cap and two straps."""
    W = F.leg
    y0 = F.b.sided('shin', 'L')[1] + .004
    base = slab(polygon([(-.060, -.084), (.060, -.084), (.070, -.02), (.070, .03), (.058, .086), (-.058, .086), (-.070, .03), (-.070, -.02)], .022, 52), .011, .006, .003, 3, 'cordura', 'knee_pad')
    cap = slab(polygon([(-.040, -.066), (.040, -.066), (.051, -.01), (.049, .034), (.034, .064), (-.034, .064), (-.049, .034), (-.051, -.01)], .020, 48), .009, .006, .0125, 4, 'plastic', 'knee_cap')
    out = [W.lay(base, 0, y0, h=.001), W.lay(cap, 0, y0, h=.011)]
    for dy in (.060, -.058):
        y = y0 + dy
        a = np.linspace(0, 1, 41)[:-1] * float(np.interp(y, W.y, W.around))
        P = W.at(a, np.full(40, y), .002)
        out.append(ribbon(P, W.at(a, np.full(40, y), .1) - P, .032, .0022, 'webbing', 'knee_strap', True))
    for p in out:
        p.key = p.name
    return out + [p.mirror() for p in out]


def helmet(F, faces=None, cover=True):
    """Helmet with its edge, the cloth cover, lining and chin strap."""
    _, H = shell()
    out = [outward(sheets(H, 'helmet', 'helmet'), np.array([0, 1.70, MID[1]]))]
    t = np.arange(72) / 72 * 2 * np.pi
    R = H[-1]
    c = np.array([MID[0], 0, MID[1]])
    d = (R - c) * [1, 0, 1]
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    out.append(ribbon(R - d * .001 + [0, .002, 0], d, .011, .0028, 'rubber', 'rim', True))
    # Lining: the inside of the shell, dark.
    _, I = shell(48, 9, -.010)
    q = outward(sheets(I, 'lining', 'lining'), np.array([0, 1.70, MID[1]]))
    q.f, q.uv = q.f[:, ::-1], q.uv[:, ::-1]
    out.append(q)
    if cover:
        z = np.load(f'{OUT}/net.npz')
        n, r = int(z['n']), int(z['rings'])
        l = np.column_stack([z['flat'], np.full(len(z['v']), .1), np.zeros(len(z['v']))])
        # Half the points carry the shape, the fine folds go into the picture.
        out.append(outward(Piece(z['v'], z['f'], z['flat'][z['f']], l, 'net', 'net'), np.array([0, 1.70, MID[1]])))
    return out


def chinstrap(P, faces):
    """Straps from the helmet to the chin, on the skin of this head."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    from scipy.interpolate import CubicSpline
    t = BVHTree.FromPolygons(P.tolist(), faces.tolist())
    out = []

    def on(c, n, room):
        q = CubicSpline(np.linspace(0, 1, len(c)), np.array(c), axis=0)(np.linspace(0, 1, n))
        V, N = [], []
        for p in q:
            a, m, _, _ = t.find_nearest(Vector(p))
            m = np.array(m)
            o = np.array(p) - np.array(a)
            m = m if np.linalg.norm(o) < 1e-5 or o @ m > 0 else m
            V.append(np.array(a) + m * room if o @ m < room + .012 else np.array(p))
            N.append(m)
        from scipy.ndimage import gaussian_filter1d
        return gaussian_filter1d(np.array(V), 1.2, axis=0, mode='nearest'), gaussian_filter1d(np.array(N), 1.5, axis=0, mode='nearest')
    k = P[(np.abs(P[:, 0]) < .006) & (P[:, 1] > 1.565) & (P[:, 1] < 1.5995)]
    chin = k[k[:, 2].argmin()]
    under = np.array([0, chin[1] - .020, chin[2] + .018])
    j = np.array([-.066, 1.612, -.062])
    for c, w, n in (([[-.112, 1.700, -.098], [-.082, 1.655, -.082], j], .015, 9), ([[-.112, 1.668, .012], [-.088, 1.640, -.028], j], .015, 9)):
        V, N = on(c, n, .0025)
        s = ribbon(V, N, w, .0018, 'webbing', 'chin_strap')
        out += [s, s.mirror()]
    V, N = on([j, [-.045, 1.592, -.118], chin + [-.016, -.004, .004], chin + [0, -.004, 0], chin + [.016, -.004, .004], [.045, 1.592, -.118], j * [-1, 1, 1]], 27, .0025)
    out.append(ribbon(V, N, .017, .0018, 'webbing', 'chin'))
    m = slice(9, 18)
    out.append(ribbon(V[m] + N[m] * .0015, N[m], np.interp(np.arange(9), [0, 2, 4, 6, 8], [.016, .027, .031, .027, .016]), .0042, 'rubber', 'chin_cup'))
    return out


def blue(F, front='mags'):
    out = carrier(F) + belt(F)
    out += dict(mags=mags, boxes=boxes, rounds=rounds40)[front](F)
    out += pack(F) + knee(F) + radio(F, F.back - .185, 1.262)
    return out + sides(F) + admin(F) + cargo(F)


def sides(F):
    """Dressing pouch on the left, two pouches for hand grenades on the right."""
    W = F.chest
    out = put(W, pouch(.120, .150, .058, .060, key='med', bulge=.008), .262, 1.150, h=.011)
    nade = pouch(.060, .086, .052, .040, key='nade', strap=.020, soft=.016, bulge=.006, buckle=False)
    for a in (-.215, -.284):
        out += put(W, nade, a, 1.172, h=.011)
    return out


def admin(F):
    return put(F.chest, [slab(rounded(.150, .088, .010, 44), .017, .006, .004, 3, 'cordura', 'admin')], 0, 1.352, h=.030)


def cargo(F, kind='pocket', y=.735, a=.135):
    """Large pockets with a flap on the outside of the thighs."""
    W = F.leg
    b = slab(rounded(.150, .170, .014, 44), .017, .009, .0045, 3, kind, 'cargo')
    f = slab(rounded(.158, .062, .010, 36), .0042, .0022, .0008, 2, kind, 'cargo_flap')
    f.v += [0, .062, .0195]
    out = []
    for p in (b, f):
        p.key = p.name
        q = W.lay(p, a, y, 1.5, .0005)
        q.key = p.name
        out.append(q)
    return out + [q.mirror() for q in out]


# ---------------------------------------------------------------- irregular fighters: what they carry
def ways(F, xs, y0, y1, n=44, room=.003):
    """Strap over the left shoulder from height y0 on the chest to height y1 on the back. xs: distances from the middle, evenly spread along the way."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    from scipy.interpolate import PchipInterpolator
    from scipy.ndimage import gaussian_filter1d
    t = BVHTree.FromPolygons(F.top[0].tolist(), F.top[1].tolist())
    c, up = 1.385, .11
    r = [(y, 0.0) for y in np.arange(y0, c, .010)] + [(c, q) for q in np.radians(np.arange(4, 180, 6))] + [(y, np.pi) for y in np.arange(c, y1, -.010)]
    s = np.concatenate([[0], np.cumsum([abs(b[0] - a[0]) + abs(b[1] - a[1]) * up for a, b in zip(r, r[1:])])])
    u = np.linspace(0, s[-1], n)
    Y, G = np.interp(u, s, [a[0] for a in r]), np.interp(u, s, [a[1] for a in r])
    X = PchipInterpolator(np.linspace(0, 1, len(xs)), xs)(u / s[-1])
    P, N = [], []
    for y, q, x in zip(Y, G, X):
        o, d = np.array([-x, y, -.012]), np.array([0, np.sin(q), -np.cos(q)])
        h = t.ray_cast(Vector(o + d * .40), Vector(-d), .40)
        P.append(np.array(h[0]) if h[0] is not None else o + d * .10)
        N.append(d)
    P, N = gaussian_filter1d(np.array(P), 1.0, axis=0, mode='nearest'), gaussian_filter1d(np.array(N), 1.2, axis=0, mode='nearest')
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    return P + N * room, N


def band(F, y, w, name='band', h=.002, thick=.0028, kind='webbing', tilt=0.0, wave=0.0):
    """Strap round the body."""
    r = float(np.interp(y, F.chest.y, F.chest.around))
    a = np.linspace(0, 1, 73)[:-1] * r
    t = a / r * 2 * np.pi
    yy = y + tilt * np.sin(t) + wave * np.cos(t)
    P = F.chest.at(a, yy, h)
    return ribbon(P, F.chest.at(a, yy, h + .1) - P, w, thick, kind, name, True)


def ak(kind='canvas', key='ak', flap=.052, h=.186, w=.076, d=.044, strap=.018):
    """Pouch for two curved magazines: longer, its lower end narrower."""
    out = pouch(w, h, d, flap, kind, key, strap, soft=.011, bulge=.007, buckle=False)
    b = slab(rounded(.013, .026, .0045, 20), .008, .003, .001, 2, 'plastic', key + '_toggle')
    b.v += [0, h / 2 - flap - .004, d + .010]
    b.key = b.name
    return out + [b]


def chest_rig(F):
    """Band across the chest with four magazine pouches, two small ones and straps that cross on the back."""
    W = F.chest
    out = put(W, [slab(rounded(.42, .150, .020, 60), .008, .003, .001, 3, 'canvas', 'rig')], 0, 1.205)
    p = ak()
    for i in range(4):
        out += put(W, p, (i - 1.5) * .083, 1.196 + (.003 if i % 2 else 0), turn=(-1.2, .8, -.6, 1.5)[i], h=.008)
    s = pouch(.066, .086, .038, .036, 'canvas', 'small', .016, bulge=.008, buckle=False)
    for a in (-.215, .215):
        out += put(W, s, a, 1.196, h=.008)
    out.append(band(F, 1.218, .036, 'rig_band', tilt=0, wave=-.004))
    for m in (0, 1):
        P, N = ways(F, [.135, .110, .088, .070, -.045], 1.262, 1.212)
        r = ribbon(P + N * .0022 * m, N, .038, .0030, 'webbing', 'cross')
        r.key = 'cross'
        out.append(r.mirror() if m else r)
    return out


def improvised(F):
    """Thin cloth vest with pouches of different origin, none of them quite straight."""
    W = F.chest
    half = [(.008, -.190), (.150, -.190), (.158, -.04), (.140, .050), (.110, .110), (.100, .185), (.066, .185), (.040, .100), (.012, .030)]
    a = slab(polygon(half, .018, 60), .0065, .003, .0015, 4, 'canvas', 'vest_front')
    out = [W.lay(a, 0, 1.268), W.lay(Piece(a.v * [-1, 1, 1], a.f[:, ::-1], a.uv[:, ::-1], a.l, a.kind, a.name), 0, 1.268)]
    back = slab(polygon([(-.165, -.19), (.165, -.19), (.170, -.02), (.140, .060), (.112, .12), (.102, .20), (-.102, .20), (-.112, .12), (-.140, .060), (-.170, -.02)], .025, 72), .0065, .003, .0015, 4, 'canvas', 'vest_back')
    out.append(W.lay(back, F.back, 1.268))
    P, N = F.shoulder(.086, .084)
    t = ribbon(P, N, .072, .0065, 'canvas', 'vest_shoulder', edge=.003)
    out += [t, t.mirror()]
    for y, w in ((1.150, .026), (1.230, .022)):
        out.append(band(F, y, w, f'tie{y}', h=.0015, thick=.0022))
    p = ak()
    out += put(W, p, .062, 1.172, turn=-2.5, h=.0065) + put(W, p, .143, 1.168, turn=1.5, h=.0065)
    q = pouch(.128, .148, .050, .062, 'canvas2', 'big', .022, bulge=.012, buckle=False)
    out += put(W, q, -.098, 1.162, turn=3.0, h=.0065)
    c = pouch(.082, .072, .026, .034, 'canvas2', 'chest', .014, bulge=.005, buckle=False)
    out += put(W, c, .090, 1.318, turn=-3.5, h=.0065)
    k = pouch(.060, .088, .042, .034, 'canvas', 'side', .016, bulge=.010, buckle=False)
    out += put(W, k, -.212, 1.180, turn=-2, h=.003)
    # A bottle in a sling at the back of the hip.
    b = slab(rounded(.074, .170, .034, 40), .066, .030, .004, 4, 'canvas2', 'bottle')
    out += put(W, [b], F.back - .085, 1.140, turn=4, h=.006)
    return out


def heavy(F):
    """Load vest: panels, four magazine pouches, large side pouches, shoulder pads and a rucksack."""
    W = F.chest
    out = carrier(F, thick=.022, strap=.074, side=True, kind='canvas')
    p = ak()
    for i in range(4):
        out += put(W, p, (i - 1.5) * .082, 1.160, turn=(1.0, -.8, .6, -1.4)[i], h=.022)
    c = pouch(.070, .078, .030, .034, 'canvas', 'small', .016, bulge=.006, buckle=False)
    out += put(W, c, -.052, 1.318, turn=1, h=.022) + put(W, c, .048, 1.316, turn=-1.5, h=.022)
    q = pouch(.128, .160, .062, .062, 'canvas', 'big', .022, bulge=.012, buckle=False)
    out += put(W, q, .268, 1.142, turn=-1.5, h=.011) + put(W, q, -.268, 1.146, turn=2, h=.011)
    P, N = F.shoulder(.100, .118, 26, .020, 40, 140)
    s = ribbon(P, N, .090, .013, 'canvas', 'pad', edge=.006)
    out += [s, s.mirror()]
    out += pack(F, .300, .400, .125, 1.262, .022, 'canvas')
    # Blanket roll over the pack.
    u = np.linspace(-1, 1, 25)
    c0 = W.at(np.array([float(np.interp(1.47, W.y, W.around)) / 2]), np.array([1.47]), .085)[0]
    R = .052 * (1 - .12 * u ** 6)
    roll = tube(np.stack([c0[0] + u * .185, c0[1] + .006 * np.sin(u * 2 + 1), c0[2] + .004 * np.cos(3 * u)], 1), R, 18, 'cloth', 'roll')
    out.append(roll)
    for x in (-.10, .10):
        t = np.linspace(0, 2 * np.pi, 25)[:-1]
        c1 = c0 + [x, 0, 0]
        d = np.stack([np.zeros(24), np.cos(t), np.sin(t)], 1)
        k = ribbon(c1 + d * .0525, d, .022, .0025, 'webbing', 'roll_strap', True)
        k.key = 'roll_strap'
        out.append(k)
    return out


def tactical(F):
    """Plain vest with a panel in front and behind, three magazine pouches and two others."""
    W = F.chest
    out = carrier(F, thick=.026, strap=.056, kind='canvas')
    p = ak(flap=.060, h=.176)
    for i in range(3):
        out += put(W, p, (i - 1) * .086, 1.156, h=.026)
    q = pouch(.104, .128, .046, .052, 'canvas', 'side', .020, bulge=.008, buckle=False)
    out += put(W, q, .250, 1.156, h=.011) + put(W, q, -.250, 1.156, h=.011)
    c = slab(rounded(.110, .070, .010, 40), .016, .006, .004, 3, 'canvas', 'admin')
    out += put(W, [c], .030, 1.340, h=.026)
    return out


# ---------------------------------------------------------------- irregular fighters: heads
class Skull:
    """Surface over all heads, pulled smooth: a = angle from the front (left positive), s = 0 at the top, 1 at the bottom of the neck."""

    def __init__(self, heads, faces, ns=110, na=144, smooth=(2.2, 3.0), close=9):
        from mathutils import Vector
        from mathutils.bvhtree import BVHTree
        from scipy.ndimage import gaussian_filter, maximum_filter, minimum_filter
        trees = [BVHTree.FromPolygons(P.tolist(), faces.tolist()) for P in heads]
        self.s, self.a = np.linspace(0, 1, ns), np.arange(na) / na * 2 * np.pi - np.pi
        # Down to s = .45 the rays turn from upright to level, below that they stay level.
        k = np.clip(self.s / .45, 0, 1)
        self.e = np.pi / 2 * (1 - k)
        self.O = np.zeros((ns, 3))
        self.O[:, 1] = np.where(self.s < .45, 1.722 - .012 * k, 1.710 - (self.s - .45) / .55 * .235)
        self.O[:, 2] = np.interp(self.O[:, 1], [1.475, 1.54, 1.60, 1.66, 1.72], [-.020, -.036, -.052, -.055, -.058])
        ca, sa = np.cos(self.a), np.sin(self.a)
        self.D = np.stack([-sa[None] * np.cos(self.e)[:, None], np.repeat(np.sin(self.e)[:, None], na, 1), -ca[None] * np.cos(self.e)[:, None]], -1)
        R = np.zeros((ns, na))
        for i in range(ns):
            for j in range(na):
                d = Vector(self.D[i, j])
                o = Vector(self.O[i])
                h = [t.ray_cast(o + d * .30, -d, .299)[3] for t in trees]
                h = [x for x in h if x is not None]
                R[i, j] = .30 - min(h) if h else np.nan
        # The shoulders begin below: rays that hit them say nothing about the neck.
        R = np.minimum(R, np.interp(self.O[:, 1], [1.48, 1.52, 1.57, 1.60], [.094, .088, .080, .5])[:, None])
        for i in range(ns):
            m = np.isfinite(R[i])
            R[i] = np.interp(self.a, self.a[m], R[i, m], period=2 * np.pi) if m.any() else R[i - 1]
        self.raw = R
        q = minimum_filter(maximum_filter(R, (close, close), mode=('nearest', 'wrap')), (close, close), mode=('nearest', 'wrap'))
        self.R = gaussian_filter(q, smooth, mode=('nearest', 'wrap'))
        # Nose and chin keep their place under the cloth; ears are pressed to the head, the skin below covers is left out.
        front = np.clip((np.radians(75) - np.abs(self.a)) / .3, 0, 1)
        for _ in range(4):
            d = np.maximum(R + .0012 - self.R, 0) * front
            self.R += gaussian_filter(maximum_filter(d, (3, 3), mode=('nearest', 'wrap')), (1.2, 1.6), mode=('nearest', 'wrap')) * 1.4
        self.y = self.O[:, 1] + self.D[:, na // 2, 1] * self.R[:, na // 2]

    def at(self, s, a, h=0.0):
        from scipy.ndimage import map_coordinates
        s, a = np.broadcast_arrays(np.asarray(s, float), np.asarray(a, float))
        i = np.clip(s, 0, 1) * (len(self.s) - 1)
        j = np.mod(a + np.pi, 2 * np.pi) / (2 * np.pi) * len(self.a)
        k = np.concatenate([self.R, self.R[:, :3]], 1)
        r = map_coordinates(k, [i, j], order=1, mode='nearest')
        o = np.stack([np.interp(i, np.arange(len(self.s)), self.O[:, c]) for c in range(3)], -1)
        e = np.interp(i, np.arange(len(self.s)), self.e)
        d = np.stack([-np.sin(a) * np.cos(e), np.sin(e), -np.cos(a) * np.cos(e)], -1)
        return o + d * (r + h)[..., None]

    def down(self, y, a):
        """s at which the surface has height y in direction a."""
        y, a = np.broadcast_arrays(np.asarray(y, float), np.asarray(a, float))
        t = np.linspace(0, 1, 240)
        out = np.zeros(y.shape)
        for i in np.ndindex(y.shape):
            Y = self.at(t, np.full(240, a[i]))[:, 1]
            out[i] = np.interp(-y[i], -Y, t)
        return out


def folds(shape, seed, ru, rv, amp, ridge=True):
    """Soft wrinkles over a grid that closes in its second direction."""
    from scipy.ndimage import gaussian_filter
    r = np.random.default_rng(seed)
    out = np.zeros(shape)
    for o in range(3):
        q = gaussian_filter(r.normal(size=shape), (ru / 2 ** o, rv / 2 ** o), mode=('reflect', 'wrap'))
        q /= q.std()
        out += (1 - np.abs(q) * 1.1 if ridge else q) / 1.9 ** o
    return out * amp


def cap(K, low, h, kind, name, rows=30, n=112, wave=None, top=0.0, seam=None):
    """Cloth over the head from its top (or from the line top) to the line low(a), h above it."""
    a = np.arange(n) / n * 2 * np.pi - np.pi
    s1 = K.down(low(np.abs(a)) if callable(low) else np.full(n, low), a)
    s0 = K.down(top(np.abs(a)), a) if callable(top) else np.full(n, .004)
    u = np.linspace(0, 1, rows)[:, None]
    S = s0 + (s1 - s0) * u
    H = h(u, a[None]) if callable(h) else np.full((rows, n), h)
    if wave is not None:
        H = H + wave
    P = K.at(S, np.broadcast_to(a, (rows, n)), H)
    y = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))])
    if callable(top):
        r = .085
        uv = np.stack([np.broadcast_to(a * r, (rows, n)), np.broadcast_to(y[:, None], (rows, n))], -1)
        uv = np.concatenate([uv, uv[:, :1] + [2 * np.pi * r, 0]], 1)
        m = n + 1
        P = np.concatenate([P, P[:, :1]], 1)
        i, j = np.meshgrid(np.arange(rows - 1), np.arange(n), indexing='ij')
        f = np.stack([i * m + j, i * m + j + 1, (i + 1) * m + j + 1, (i + 1) * m + j], -1).reshape(-1, 4)
        U = uv.reshape(-1, 2)
        e = np.minimum(u, 1 - u) * y[-1]
        l = np.concatenate([U, np.broadcast_to(e, (rows, m)).reshape(-1, 1), np.concatenate([H, H[:, :1]], 1).reshape(-1, 1)], 1)
        p = Piece(P.reshape(-1, 3), f, U[f], l, kind, name)
    else:
        q = y + .003
        uv = np.stack([q[:, None] * np.sin(a), -q[:, None] * np.cos(a)], -1)
        p = sheets(P, kind, name, uv)
        p.l[:, 2] = np.repeat((1 - u) * y[-1], n, 1).ravel()
        p.l[:, 3] = H.ravel()
    return outward(p, np.array([0, 1.66, -.055]))


def hem(K, line, h, w, thick, kind, name, n=112, tilt=None):
    """Band along a line round the head."""
    a = np.arange(n) / n * 2 * np.pi - np.pi
    y = line(np.abs(a)) if callable(line) else np.full(n, line)
    s = K.down(y, a)
    H = h if np.ndim(h) else np.full(n, h)
    P = K.at(s, a, H)
    N = K.at(s, a, H + .05) - P
    return ribbon(P, N, w, thick, kind, name, True)


deg = lambda *p: (lambda a: np.interp(a, np.radians([q[0] for q in p]), [q[1] for q in p]))
HAIR_LINE = deg((0, 1.742), (30, 1.741), (55, 1.733), (75, 1.722), (95, 1.704), (120, 1.690), (150, 1.660), (180, 1.652))


def bandana(K):
    """Cloth tied tightly over the hair, knot and two ends at the back."""
    n, rows = 112, 30
    a = np.arange(n) / n * 2 * np.pi - np.pi
    u = np.linspace(0, 1, rows)[:, None]
    # Folds run from the brow to the knot.
    t = np.abs(a) / np.pi
    w = .0024 * np.sin(u * 26 + t * 5 + 1.5 * np.sin(a * 2)) * np.clip(t * 1.6 - .2, 0, 1) * np.clip(u * 2, 0, 1) + folds((rows, n), 3, 4, 6, .0010)
    out = [cap(K, HAIR_LINE, .0062, 'cloth', 'bandana', rows, n, w)]
    out.append(hem(K, lambda q: HAIR_LINE(q) + .012, .0110, .032, .0030, 'cloth', 'bandana_band'))
    k = K.at(K.down(np.array([1.664]), np.array([np.pi])), np.array([np.pi]), .012)[0]
    knot = slab(rounded(.034, .026, .011, 24), .018, .009, .004, 3, 'cloth', 'knot')
    knot.v = k + knot.v * [-1, 1, 1] + [0, 0, -.004]
    out.append(fixed(knot))
    for x, d, l in ((-1, .016, .105), (1, .020, .085)):
        out.append(drop(k + [x * .006, -.004, .002], [(x * d * .5, -l * .35, .008), (x * d, -l * .7, .010), (x * d * 1.2, -l, .006)], .050, 'cloth', 'tail', 11 + x, 9, .0022, (x * .3, 0, 1), .0045, 1.5))
    return out


def opening(K, p, cx, cy, rx, ry, power=2.6):
    """Cuts an oval opening into a piece that covers the face; the edge follows the oval exactly."""
    d = p.v - [cx, cy, 0]
    front = p.v[:, 2] < -.075
    k = (np.abs(d[:, 0] / rx) ** power + np.abs(d[:, 1] / ry) ** power) ** (1 / power)
    inside = (k < 1) & front
    keep = ~inside[p.f].all(1)
    # What is left of the inside moves out onto the edge.
    use = np.zeros(len(p.v), bool)
    use[p.f[keep].ravel()] = True
    m = np.nonzero(inside & use)[0]
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    t = BVHTree.FromPolygons(p.v.tolist(), p.f.tolist())
    new = p.v.copy()
    for i in m:
        q = d[i, :2] / max(k[i], .05)
        h = t.ray_cast(Vector((cx + q[0], cy + q[1], -.40)), Vector((0, 0, 1.0)), .5)
        if h[0] is not None:
            new[i] = np.array(h[0])
    p.v = new
    p.f, p.uv = p.f[keep], p.uv[keep]
    w = np.linspace(0, 2 * np.pi, 49)[:-1]
    c, s = np.cos(w), np.sin(w)
    r = (np.abs(c) ** power + np.abs(s) ** power) ** (-1 / power)
    E = []
    for x, y in zip(cx + rx * r * c, cy + ry * r * s):
        h = t.ray_cast(Vector((x, y, -.40)), Vector((0, 0, 1.0)), .5)
        E.append(np.array(h[0]))
    return p, np.array(E)


def balaclava(K):
    """Knitted hood with one opening for both eyes."""
    n, rows = 144, 64
    w = folds((rows, n), 11, 5, 9, .0011)
    a = np.arange(n) / n * 2 * np.pi - np.pi
    u = np.linspace(0, 1, rows)[:, None]
    # Bunches up on the neck.
    w = w + .0030 * np.clip((u - .72) / .15, 0, 1) * np.sin(u * 95 + 1.2 * np.sin(a * 2 + 1) + .8 * np.sin(a * 5))
    p = cap(K, 1.488, .0042, 'knit', 'balaclava', rows, n, w)
    p, E = opening(K, p, 0, 1.6905, .0530, .0165)
    rim = tube(E, .0030, 6, 'knit', 'eye_rim', closed=True)
    return [p, rim]


def half_mask(K):
    """Cloth from the bridge of the nose down to the collar."""
    n, rows = 120, 34
    top = deg((0, 1.672), (14, 1.668), (35, 1.655), (60, 1.652), (85, 1.654), (110, 1.655), (140, 1.640), (180, 1.625))
    a = np.arange(n) / n * 2 * np.pi - np.pi
    u = np.linspace(0, 1, rows)[:, None]
    w = folds((rows, n), 21, 3.5, 9, .0016) + .0028 * np.clip(u * 2.2 - .7, 0, 1) * np.sin(u * 30 + 2.0 * np.sin(a) + .7 * np.sin(a * 3 + 1))
    return [cap(K, 1.492, lambda u, a: .0035 + .006 * np.broadcast_to(u, np.broadcast(u, a).shape), 'cloth', 'mask', rows, n, w, top), hem(K, lambda q: top(q) - .002, .0045, .007, .0025, 'cloth', 'mask_edge')]


def loop(K, y, h, w, thick, kind, name, seed, tilt=0.0, wave=0.0, n=96, crease=3):
    """Folded cloth wound round the head or the neck once: a wide soft band with creases along it."""
    a = np.arange(n) / n * 2 * np.pi - np.pi
    m = 11
    r = np.random.default_rng(seed)
    ph = r.uniform(0, 6.28, 6)
    c = np.linspace(-1, 1, m)[:, None]
    yy = y + tilt * np.cos(a) + wave * np.sin(a) + c * w / 2 * (1 + .10 * np.sin(2 * a + ph[0]) + .06 * np.sin(5 * a + ph[1]))
    fat = np.sqrt(np.clip(1 - np.abs(c) ** 2.6, 0, 1)) * thick * (1 + .18 * np.sin(3 * a + ph[2]) + .10 * np.sin(7 * a + ph[3]))
    cr = .0030 * np.sin(c * crease * np.pi + 1.3 * np.sin(a + ph[4]) + .8 * np.sin(3 * a + ph[5]))
    P = K.at(K.down(np.clip(yy, 1.480, 1.80), np.broadcast_to(a, yy.shape)), np.broadcast_to(a, yy.shape), h + fat + cr * (1 - np.abs(c) ** 3))
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1))])
    R = .10
    uv = np.stack([np.broadcast_to(a * R, (m, n)), np.broadcast_to(s[:, None], (m, n))], -1)
    uv = np.concatenate([uv, uv[:, :1] + [2 * np.pi * R, 0]], 1)
    P = np.concatenate([P, P[:, :1]], 1)
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n), indexing='ij')
    q = n + 1
    f = np.stack([i * q + j, i * q + j + 1, (i + 1) * q + j + 1, (i + 1) * q + j], -1).reshape(-1, 4)
    U = uv.reshape(-1, 2)
    l = np.concatenate([U, np.broadcast_to((s[-1] / 2 - np.abs(s - s[-1] / 2))[:, None], (m, q)).reshape(-1, 1), np.broadcast_to(np.concatenate([fat, fat[:, :1]], 1), (m, q)).reshape(-1, 1)], 1)
    return outward(Piece(P.reshape(-1, 3), f, U[f], l, kind, name), np.array([0, y, -.05]))


def drop(P0, way, width, kind, name, seed, n=16, thick=.003, normal=(0, 0, -1), depth=.011, waves=2.5):
    """Hanging end of a cloth: gathered at the top, wider and calmer below, seen from both sides."""
    from scipy.interpolate import CubicSpline
    q = np.linspace(0, 1, n)
    P = CubicSpline(np.linspace(0, 1, len(way) + 1), np.array([P0] + [np.add(P0, w) for w in way]), axis=0)(q)
    r = np.random.default_rng(seed)
    f = r.uniform(0, 6.28, 4)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    N = np.tile(np.asarray(normal, float), (n, 1))
    N -= T * (N * T).sum(1, keepdims=True)
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    B = np.cross(T, N)
    m = 13
    u = np.linspace(-1, 1, m)
    w = np.interp(q, [0, .25, .7, 1], [.38, .72, .96, 1.0]) * width / 2
    a = np.interp(q, [0, .3, 1], [1.0, .8, .45]) * depth
    G = np.stack([P + B * (w * x * (1 + .05 * np.sin(q * 7 + f[0] + x)))[:, None] + N * (a * np.sin(x * waves * np.pi + f[1] + q * 1.3) + a * .5 * np.sin(x * 9 + f[2] - q * 2))[:, None] + T * (.012 * np.sin(x * 2 + f[3]) * (q > .99))[:, None] for x in u], 1)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    uv = np.stack([np.broadcast_to(u * width / 2, (n, m)), np.broadcast_to(s[:, None], (n, m))], -1).reshape(-1, 2)
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij')
    k = np.stack([i * m + j, i * m + j + 1, (i + 1) * m + j + 1, (i + 1) * m + j], -1).reshape(-1, 4)
    v = G.reshape(-1, 3)
    e = np.minimum(np.broadcast_to((1 - np.abs(u)) * width / 2, (n, m)), np.broadcast_to((s[-1] - s)[:, None] + .001, (n, m))).reshape(-1, 1)
    c = np.cross(v[k[:, 2]] - v[k[:, 0]], v[k[:, 3]] - v[k[:, 1]])
    if (c @ np.asarray(normal, float)).sum() < 0:
        k = k[:, ::-1]
    nn = np.repeat(N, m, 0) * thick / 2
    V = np.concatenate([v + nn, v - nn])
    F = np.concatenate([k, k[:, ::-1] + n * m])
    U = np.concatenate([uv, uv * [1, 1] + [width * 1.12, 0]])
    return Piece(V, F, U[F], np.concatenate([U, np.tile(e, (2, 1)), np.zeros((2 * n * m, 1))], 1), kind, name)


def scarf(K):
    """Thick cloth wound round the neck and over the lower face."""
    top = deg((0, 1.655), (14, 1.652), (35, 1.640), (60, 1.634), (90, 1.632), (130, 1.625), (180, 1.615))
    n, rows = 120, 26
    w = folds((rows, n), 31, 3.0, 10, .0022)
    out = [cap(K, 1.520, lambda u, a: .0045 + .010 * np.broadcast_to(u, np.broadcast(u, a).shape), 'cloth', 'scarf', rows, n, w, top)]
    out += [loop(K, 1.582, .012, .070, .016, 'cloth', 'scarf_a', 5, tilt=-.010, wave=.006), loop(K, 1.540, .018, .072, .020, 'cloth', 'scarf_b', 6, tilt=-.006, wave=-.008), loop(K, 1.508, .026, .060, .020, 'cloth', 'scarf_c', 7, tilt=-.012, wave=.004)]
    k = K.at(K.down(np.array([1.535]), np.array([.50])), np.array([.50]), .022)[0]
    out.append(drop(k, [(-.004, -.045, -.028), (-.006, -.10, -.040), (-.004, -.165, -.046)], .120, 'cloth', 'scarf_end', 3, normal=(-.25, .1, -1)))
    return out


def keffiyeh(K):
    """Woven cloth wound round the head several times, one end falls over the shoulder."""
    n, rows = 112, 26
    w = folds((rows, n), 41, 3.0, 6, .0018)
    low = lambda q: HAIR_LINE(q) + .012
    out = [cap(K, low, .0085, 'woven', 'keff_top', rows, n, w)]
    out += [loop(K, 1.742, .008, .052, .013, 'woven', 'keff_a', 8, tilt=.012, wave=.007), loop(K, 1.724, .013, .050, .014, 'woven', 'keff_b', 9, tilt=.022, wave=-.008), loop(K, 1.712, .009, .046, .012, 'woven', 'keff_c', 10, tilt=.034, wave=.003)]
    k = K.at(K.down(np.array([1.672]), np.array([2.45])), np.array([2.45]), .020)[0]
    out.append(drop(k, [(-.008, -.060, .006), (-.014, -.13, .022), (-.012, -.215, .050)], .125, 'woven', 'keff_end', 4, 18, normal=(-.6, 0, 1)))
    k = K.at(K.down(np.array([1.665]), np.array([np.pi])), np.array([np.pi]), .016)[0]
    out.append(drop(k, [(.008, -.055, .006), (.014, -.11, .022), (.016, -.165, .044)], .135, 'woven', 'keff_end2', 5, 14, normal=(.1, 0, 1)))
    return out


VESTS = dict(VEST_IMPROVISED=improvised, CHEST_RIG=chest_rig, VEST_HEAVY=heavy, VEST_TACTICAL=tactical)
COVERS = dict(BANDANA=bandana, BALACLAVA=balaclava, HALF_MASK=half_mask, SCARF=scarf, KEFFIYEH=keffiyeh)


if __name__ == '__main__' and sys.argv[1:2] == ['net']:
    net()
