"""Shapes for the equipment of the fighters: slabs and pouches with soft edges that lie on the body, straps, and what covers the head.
Every piece carries its own flat measure in metres, so seams, webbing and wear can be drawn exactly, and an outline in the picture without distortion."""
import numpy as np
import bpy  # noqa: F401, mathutils only exists after it
from scipy.ndimage import gaussian_filter, maximum_filter, minimum_filter


class Piece:
    """v: vertices, f: quads, uv: per corner in metres, l: per vertex (x, y, distance to the edge, height above the ground of the piece) in metres, kind: what it is made of."""

    def __init__(self, v, f, uv, l, kind, name=''):
        self.v, self.f, self.uv, self.l, self.kind, self.name = np.asarray(v, float), np.asarray(f), np.asarray(uv, float), np.asarray(l, float), kind, name
        # Pieces with the same key share their place in the picture.
        self.key = None
        self.bone = None

    def mirror(self, name=None):
        p = Piece(self.v * [-1, 1, 1], self.f[:, ::-1], self.uv[:, ::-1], self.l, self.kind, name or self.name)
        p.key, p.bone = self.key, self.bone
        return p


def rounded(w, h, r, n=40):
    """Outline of a rectangle with round corners, anticlockwise, evenly spread points."""
    r = min(r, w / 2 - 1e-5, h / 2 - 1e-5)
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        a = np.radians(np.linspace(a0, a0 + 90, 9))
        pts.append(np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], 1))
    return even(np.concatenate(pts), n)


def polygon(pts, r, n=48):
    """Outline with rounded corners through a list of points."""
    p = np.asarray(pts, float)
    out = []
    m = len(p)
    for i in range(m):
        a, b, c = p[i - 1], p[i], p[(i + 1) % m]
        u, w = (a - b) / np.linalg.norm(a - b), (c - b) / np.linalg.norm(c - b)
        k = min(r[i] if hasattr(r, '__len__') else r, np.linalg.norm(a - b) * .48, np.linalg.norm(c - b) * .48)
        t = np.linspace(0, 1, 7)[:, None]
        out.append((1 - t) ** 2 * (b + u * k) + 2 * t * (1 - t) * b + t * t * (b + w * k))
    q = np.concatenate(out)
    if (q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]).sum() < 0:
        q = q[::-1]
    return even(q, n)


def even(p, n):
    d = np.linalg.norm(np.roll(p, -1, 0) - p, axis=1)
    p = p[d > 1e-7]
    q = np.concatenate([p, p[:1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.arange(n) / n * s[-1]
    return np.stack([np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])], 1)


def inset(p, d):
    """Outline moved inwards by d metres; shrinks towards the middle where it would fold over."""
    e = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    n = np.stack([-e[:, 1], e[:, 0]], 1)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    return p + n * d


def slab(line, thick, soft=.008, bulge=0.0, rings=4, kind='cordura', name='', under=.0, hollow=None):
    """Padded shape over an outline: the edge is round, the middle stands out by bulge. Local places are x, y, height."""
    n = len(line)
    c = line.mean(0)
    lv = []
    # From the ground up the side, round the edge, then to the middle.
    for y in (-under, max(thick - soft, 0) * .55):
        lv.append((line, y, 0.0))
    for a in (20, 45, 70):
        a = np.radians(a)
        lv.append((inset(line, soft * (1 - np.cos(a))), max(thick - soft, 0) + soft * np.sin(a), 0.0))
    base = inset(line, soft)
    for k in np.linspace(0, 1, rings + 1)[:-1]:
        lv.append((c + (base - c) * (1 - k), thick, k))
    lv.append((c + (base - c) * .03, thick, 1.0))
    P = np.zeros((len(lv), n, 3))
    for i, (q, z, k) in enumerate(lv):
        s = 1 - (1 - k) ** 2
        P[i, :, :2] = q
        P[i, :, 2] = z + bulge * s
    if hollow is not None:
        P[..., 2] += hollow(P[..., 0], P[..., 1])
    m = len(lv)
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n), indexing='ij')
    k = (j + 1) % n
    f = np.stack([i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j], -1).reshape(-1, 4)
    # In the picture the sides are folded outwards.
    way = np.zeros(m)
    for i in range(4, -1, -1):
        way[i] = way[i + 1] + np.linalg.norm(np.concatenate([(lv[i][0] - lv[i + 1][0]).mean(0) * 0, [np.abs(lv[i][1] - lv[i + 1][1])], [np.linalg.norm(lv[i][0] - lv[i + 1][0], axis=1).mean()]]))
    U = np.zeros((m, n, 2))
    for i in range(m):
        U[i] = lv[i][0] if i >= 5 else inset(base, -way[i])
    e = np.zeros((m, n))
    for i in range(m):
        e[i] = -way[i] if i < 5 else np.linalg.norm(base - U[i], axis=1)
    l = np.concatenate([U, e[..., None], P[..., 2:]], 2)
    return Piece(P.reshape(-1, 3), f, U.reshape(-1, 2)[f], l.reshape(-1, 4), kind, name)


class Wrap:
    """Surface around an axis, measured from outside on the given meshes and pulled smooth: places by arc length a from the front (left positive), height y and distance h."""

    def __init__(self, meshes, axis, y0, y1, ny=90, nt=256, smooth=(2.5, 4), room=0.0, close=9):
        from mathutils import Vector
        from mathutils.bvhtree import BVHTree
        trees = [BVHTree.FromPolygons(v.tolist(), f.tolist()) for v, f in meshes]
        self.y = np.linspace(y0, y1, ny)
        self.t = np.arange(nt) / nt * 2 * np.pi - np.pi
        self.c = np.array([axis(y) for y in self.y])
        d = np.stack([-np.sin(self.t), -np.cos(self.t)], 1)
        R = np.full((ny, nt), np.nan)
        for i, y in enumerate(self.y):
            for j, (x, z) in enumerate(d):
                o = Vector((self.c[i, 0] + x * .45, y, self.c[i, 1] + z * .45))
                b = [q[3] for q in (t.ray_cast(o, Vector((-x, 0, -z)), .449) for t in trees) if q[3] is not None]
                if b:
                    R[i, j] = .45 - min(b)
        for i in range(ny):
            m = np.isfinite(R[i])
            if m.any():
                R[i] = np.interp(self.t, self.t[m], R[i, m], period=2 * np.pi)
        for i in range(ny):
            if not np.isfinite(R[i]).all():
                k = [q for q in range(ny) if np.isfinite(R[q]).all()]
                R[i] = R[min(k, key=lambda q: abs(q - i))]
        if close:
            R = minimum_filter(maximum_filter(R, (close, close), mode=('nearest', 'wrap')), (close, close), mode=('nearest', 'wrap'))
        self.R = gaussian_filter(R, smooth, mode=('nearest', 'wrap')) + room
        P = np.stack([self.c[:, None, 0] + d[None, :, 0] * self.R, np.repeat(self.y[:, None], nt, 1), self.c[:, None, 1] + d[None, :, 1] * self.R], -1)
        self.P = P
        q = np.linalg.norm(np.roll(P, -1, 1) - P, axis=2)
        s = np.concatenate([np.zeros((ny, 1)), np.cumsum(q, 1)], 1)
        self.around = s[:, -1]
        zero = np.array([np.interp(0, self.t, s[i, :-1]) for i in range(ny)])
        self.s = s[:, :-1] - zero[:, None]
        du = np.roll(P, -1, 1) - np.roll(P, 1, 1)
        dv = np.gradient(P, axis=0)
        n = np.cross(du, dv)
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        out = np.stack([np.tile(d[:, 0], (ny, 1)), np.zeros((ny, nt)), np.tile(d[:, 1], (ny, 1))], -1)
        self.n = n * np.sign((n * out).sum(2, keepdims=True))

    def look(self, table, a, y):
        fy = np.clip((y - self.y[0]) / (self.y[1] - self.y[0]), 0, len(self.y) - 1.001)
        i = fy.astype(int)
        w = fy - i
        out = 0
        nt = len(self.t)
        for k, g in ((i, 1 - w), (i + 1, w)):
            r = self.around[k]
            q = np.mod(a - self.s[k, 0], r) + self.s[k, 0]
            # Place in the row of this height.
            j = np.array([np.searchsorted(self.s[kk], qq, side='right') - 1 for kk, qq in zip(k.ravel(), q.ravel())]).reshape(k.shape)
            j = np.clip(j, 0, nt - 1)
            nx = np.where(j + 1 < nt, self.s[k, np.minimum(j + 1, nt - 1)], self.s[k, 0] + r)
            f = np.clip((q - self.s[k, j]) / np.maximum(nx - self.s[k, j], 1e-9), 0, 1)
            out = out + (table[k, j] * (1 - f)[..., None] + table[k, (j + 1) % nt] * f[..., None]) * g[..., None]
        return out

    def at(self, a, y, h=0.0):
        a, y = np.broadcast_arrays(np.asarray(a, float), np.asarray(y, float))
        p, n = self.look(self.P, a, y), self.look(self.n, a, y)
        n = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
        return p + n * np.asarray(h)[..., None] if np.ndim(h) else p + n * h

    def lay(self, piece, a, y, turn=0.0, h=0.0, flat=0.0, scale=1.0):
        """Puts a slab on the surface: its middle at arc length a and height y. flat: 0 = follows the curve, 1 = stands flat on it."""
        q = piece.v
        c, s = np.cos(np.radians(turn)), np.sin(np.radians(turn))
        # From outside the left of the wearer is on the right of the picture, x of the piece runs that way.
        x, u = q[:, 0] * c - q[:, 1] * s, q[:, 0] * s + q[:, 1] * c
        # The middle keeps its share of the way round at every height, so that what lies on the back stands upright.
        r = np.interp(y + u, self.y, self.around) / np.interp(y, self.y, self.around)
        P = self.at(a * r + x, y + u, q[:, 2] * scale + h)
        if flat:
            o, n = self.at(np.array([a]), np.array([y]))[0], self.look(self.n, np.array([a]), np.array([y]))[0]
            n /= np.linalg.norm(n)
            r = np.cross([0, 1.0, 0], n)
            r /= np.linalg.norm(r)
            up = np.cross(n, r)
            P = P * (1 - flat) + flat * (o + r * -x[:, None] * -1 + up * u[:, None] + n * (q[:, 2:3] * scale + h))
        out = Piece(P, piece.f, piece.uv, piece.l, piece.kind, piece.name)
        out.key, out.bone = piece.key, piece.bone
        return fixed(out)


def fixed(p):
    """Faces run anticlockwise seen from outside: the height above the ground of the piece tells where that is."""
    q = p.v[p.f]
    n = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    top = p.l[:, 3] >= np.quantile(p.l[:, 3], .7)
    c = p.v[p.l[:, 3] <= np.quantile(p.l[:, 3], .2)].mean(0)
    m = top[p.f].all(1)
    if ((q[m].mean(1) - c) * n[m]).sum() < 0:
        p.f, p.uv = p.f[:, ::-1], p.uv[:, ::-1]
    return p


def ribbon(path, normal, width, thick=.003, kind='webbing', name='', closed=False, edge=.0008):
    """Strap along a path: a flat band with narrow edges. normal: away from the body at every point."""
    P, N = np.asarray(path, float), np.asarray(normal, float)
    T = np.roll(P, -1, 0) - np.roll(P, 1, 0) if closed else np.gradient(P, axis=0)
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
    N = N - T * (N * T).sum(1, keepdims=True)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    B = np.cross(T, N)
    w = np.broadcast_to(np.asarray(width, float), (len(P),))[:, None]
    w2 = w / 2
    prof = [(-1, 0.0), (-1, thick * .7), (-1 + 2 * edge / float(np.mean(w)), thick), (0, thick * 1.04), (1 - 2 * edge / float(np.mean(w)), thick), (1, thick * .7), (1, 0.0)]
    R = np.stack([P + B * w2 * x + N * z for x, z in prof], 1)
    n, m = R.shape[:2]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    if closed:
        s = np.append(s, s[-1] + np.linalg.norm(P[0] - P[-1]))
    i, j = np.meshgrid(np.arange(n if closed else n - 1), np.arange(m - 1), indexing='ij')
    k = (i + 1) % n
    f = np.stack([i * m + j, k * m + j, k * m + j + 1, i * m + j + 1], -1).reshape(-1, 4)
    x = np.array([p[0] for p in prof]) * float(np.mean(w)) / 2 + np.array([-thick, 0, 0, 0, 0, 0, thick])
    uv = np.stack([np.stack([s[i], x[j]], -1), np.stack([s[i + 1], x[j]], -1), np.stack([s[i + 1], x[j + 1]], -1), np.stack([s[i], x[j + 1]], -1)], -2).reshape(-1, 4, 2)
    l = np.stack([np.repeat(s[:n, None], m, 1), np.tile(x, (n, 1)), np.tile(float(np.mean(w)) / 2 - np.abs(x), (n, 1)), np.tile([p[1] for p in prof], (n, 1))], -1).reshape(-1, 4)
    p = Piece(R.reshape(-1, 3), f, uv, l, kind, name)
    # Outwards along the given normals.
    q = p.v[p.f]
    g = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    if (g * np.repeat(N[:n if closed else n - 1], m - 1, 0)).sum() < 0:
        p.f, p.uv = p.f[:, ::-1], p.uv[:, ::-1]
    return p


def tube(path, r, n=8, kind='rubber', name='', cap=True, closed=False):
    P = np.asarray(path, float)
    if closed:
        P, cap = np.concatenate([P, P[:1]]), False
    T = np.gradient(P, axis=0)
    if closed:
        T[0] = T[-1] = P[1] - P[-2]
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
    u = np.cross(T, [0, 0, 1.0])
    bad = np.linalg.norm(u, axis=1) < .2
    u[bad] = np.cross(T[bad], [1.0, 0, 0])
    for i in range(1, len(u)):
        if u[i] @ u[i - 1] < 0:
            u[i] = -u[i]
    u /= np.linalg.norm(u, axis=1, keepdims=True)
    v = np.cross(T, u)
    a = np.arange(n) / n * 2 * np.pi
    r = np.broadcast_to(np.asarray(r, float), (len(P),))
    R = P[:, None] + r[:, None, None] * (u[:, None] * np.cos(a)[None, :, None] + v[:, None] * np.sin(a)[None, :, None])
    if cap:
        R = np.concatenate([P[:1, None] + (R[:1] - P[:1, None]) * .02, R, P[-1:, None] + (R[-1:] - P[-1:, None]) * .02])
    m = len(R)
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n), indexing='ij')
    k = (j + 1) % n
    f = np.stack([i * n + j, (i + 1) * n + j, (i + 1) * n + k, i * n + k], -1).reshape(-1, 4)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R.mean(1), axis=0), axis=1) + (np.abs(np.diff(np.linalg.norm(R - R.mean(1, keepdims=True), axis=2).mean(1)))))])
    c = 2 * np.pi * float(r.mean()) / n
    uv = np.stack([np.stack([s[i], j * c], -1), np.stack([s[i + 1], j * c], -1), np.stack([s[i + 1], (j + 1) * c], -1), np.stack([s[i], (j + 1) * c], -1)], -2).reshape(-1, 4, 2)
    l = np.stack([np.repeat(s[:, None], n, 1), np.tile(a * float(r.mean()), (m, 1)), np.full((m, n), .01), np.full((m, n), float(r.mean()))], -1).reshape(-1, 4)
    p = Piece(R.reshape(-1, 3), f, uv, l, kind, name)
    q = p.v[p.f]
    g = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    mid = R.mean(1)
    if (g * (q.mean(1) - np.repeat((mid[:-1] + mid[1:]) / 2, n, 0))).sum() < 0:
        p.f, p.uv = p.f[:, ::-1], p.uv[:, ::-1]
    return p
