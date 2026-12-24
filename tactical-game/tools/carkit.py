"""Surfaces, panels and solids for vehicles.

Metres. x to the right, y forward, z up, the ground is z = 0 and y = 0 lies in the middle between the axles.
Sheet metal is drawn as flat polygons on smooth mathematical surfaces. Every panel gets its own rolled edge, so the gaps between
doors, wings and bonnet are real gaps, and normals come from the surface itself, so reflections run without dents."""
import numpy as np
import shapely
from shapely.geometry import LineString, Polygon
from scipy.interpolate import CubicSpline, PchipInterpolator, RectBivariateSpline
from scipy.spatial import cKDTree
import bpy  # noqa: F401  brings mathutils
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

# What a surface is made of. The numbers are the table in src/client/render/cars.ts.
MATS = ('paint', 'plastic', 'gloss', 'rubber', 'chrome', 'satin', 'tyre', 'alloy', 'steel', 'disc', 'under', 'fabric', 'trim', 'mirror', 'plate', 'redin',
        'amber', 'gap', 'led', 'liner', 'mesh', 'bulb', 'canvas', 'wood', 'cargo', 'glass', 'screen', 'lens', 'red', 'skin2', 'pane')
M = {k: i for i, k in enumerate(MATS)}
GLASS = {M['glass'], M['screen'], M['lens'], M['red'], M['pane']}

# Edge of a panel next to a gap: distance to the middle of the gap, depth, tilt of the normal in degrees, light that gets there.
RIM = ((.0050, 0, 0, 1.0), (.0034, .0003, 22, .97), (.0023, .0012, 56, .85), (.0018, .0028, 86, .45), (.0018, .015, 90, .03))
# Edge that is folded back and can be seen from the side.
LIP = ((.0060, 0, 0, 1.0), (.0030, .0005, 28, 1.0), (.0008, .0020, 64, .95), (0, .0045, 90, .85), (0, .030, 90, .45))
# Fine edge of trim.
FINE = ((.0032, 0, 0, 1.0), (.0014, .0004, 32, 1.0), (.0002, .0018, 74, .9), (0, .0060, 90, .4))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def crease(x, at, slope, w):
    """Zero before `at`, then a straight ramp. w: how softly it bends."""
    d = (x - at) / w
    return slope * w * np.where(d < -1, 0, np.where(d > 1, d, (d + 1) ** 2 / 4))


def ring(pts, seg=.012):
    """Closed polygon with rounded corners from (u, v) or (u, v, radius)."""
    P = [np.array(p[:2], float) for p in pts]
    R = [p[2] if len(p) > 2 else 0 for p in pts]
    out = []
    for i in range(len(P)):
        a, b, c = P[i - 1], P[i], P[(i + 1) % len(P)]
        d0, d1 = a - b, c - b
        l0, l1 = np.hypot(*d0), np.hypot(*d1)
        if R[i] <= 0 or l0 < 1e-9 or l1 < 1e-9:
            out.append(b)
            continue
        d0, d1 = d0 / l0, d1 / l1
        half = np.arccos(np.clip(d0 @ d1, -1, 1)) / 2
        if half > 1.55:
            out.append(b)
            continue
        k = min(R[i] / np.tan(half), .49 * l0, .49 * l1)
        r = k * np.tan(half)
        mid = d0 + d1
        ctr = b + mid / np.hypot(*mid) * r / np.sin(half)
        a0, a1 = b + d0 * k - ctr, b + d1 * k - ctr
        t0 = np.arctan2(a0[1], a0[0])
        dt = (np.arctan2(a1[1], a1[0]) - t0 + np.pi) % (2 * np.pi) - np.pi
        n = max(2, int(np.ceil(abs(dt) / 1.57 * np.clip(np.sqrt(r / seg) * 2.4, 2, 12))))
        for j in range(n + 1):
            t = t0 + dt * j / n
            out.append(ctr + r * np.array([np.cos(t), np.sin(t)]))
    return np.array(out)


def poly(pts, holes=()):
    q = Polygon(ring(pts) if not isinstance(pts, np.ndarray) else pts, [ring(h) if not isinstance(h, np.ndarray) else h for h in holes])
    return q if q.is_valid else q.buffer(0)


def circle(cu, cv, r, n=28, a0=0.0, a1=360.0):
    t = np.radians(np.linspace(a0, a1, n + 1))
    p = np.stack([cu + r * np.cos(t), cv + r * np.sin(t)], 1)
    return p[:-1] if a1 - a0 >= 360 else p


def polys(g):
    if g.is_empty:
        return []
    return [q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'Polygon' and q.area > 1e-6]


class Mesh:
    """Collects vertices with normal, material, detail coordinates and light, for three levels of detail and for named groups.
    mirror: True = on both sides of the car, False = as drawn (right), 'L' = only on the left.
    into: other names for groups while a part of the car is drawn. left: groups for what lies on the left side, for a door that can be opened."""

    def __init__(self, table=None):
        self.parts, self.into, self.left, self.table = {}, {}, {}, table or M

    def add(self, group, lods, p, n, tri, mat, occ=1.0, uv=None, mirror=False):
        p, n, tri = np.asarray(p, float), np.asarray(n, float), np.asarray(tri, int).reshape(-1, 3)
        if not len(tri):
            return
        n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        k = len(p)
        group = self.into.get(group, group)
        side = self.left.get(group, group)
        if mirror == 'L':
            p, n, tri, mirror, group = p * [-1, 1, 1], n * [-1, 1, 1], tri[:, ::-1], False, side
        c = dict(p=p, n=n, t=tri, m=np.broadcast_to(np.asarray(self.table[mat] if isinstance(mat, str) else mat), k).copy(), o=np.broadcast_to(np.asarray(occ, float), k).copy(), u=np.zeros((k, 2)) if uv is None else np.asarray(uv, float))
        for l in lods:
            self.parts.setdefault((group, l), []).append(c)
            if mirror:
                f = np.array([-1, 1, 1.])
                # The wipers clean both halves of the windscreen differently.
                self.parts.setdefault((side if l < 2 else group, l), []).append({**c, 'p': p * f, 'n': n * f, 't': tri[:, ::-1], 'u': c['u'] * [-1, 1] if mat == 'screen' else c['u']})

    def get(self, group, lod):
        """One set of arrays with equal corners shared."""
        cs = self.parts.get((group, lod), [])
        if not cs:
            return None
        o, T = 0, []
        for c in cs:
            T.append(c['t'] + o)
            o += len(c['p'])
        P, N, U, m, a = (np.concatenate([c[k] for c in cs]) for k in 'pnumo')
        T = np.concatenate(T)
        key = np.concatenate([np.round(P * 2e4), np.round(N * 120), np.round(U * 4096), m[:, None], np.round(a[:, None] * 60)], 1).astype(np.int64)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        T = inv.reshape(-1)[T]
        T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
        return dict(p=P[first], n=N[first], u=U[first], m=m[first], o=a[first], t=T)


# ---------------------------------------------------------------- sheet metal
def _densify(r, step):
    """Splits long edges of a closed ring. step: largest length in both directions of the drawing."""
    a, b = r, np.roll(r, -1, 0)
    out = []
    for p, q in zip(a, b):
        k = max(1, int(np.ceil(np.hypot((q[0] - p[0]) / step[0], (q[1] - p[1]) / step[1]) - .02)))
        out += [p + (q - p) * j / k for j in range(k)]
    return np.array(out)


def _follow(fn, r, tol):
    """Splits edges of a ring until they stay close to the surface."""
    for _ in range(4):
        n = np.roll(r, -1, 0)
        a, m, b = fn(r), fn((r + n) / 2), fn(n)
        k = np.linalg.norm((a + b) / 2 - m, axis=1) > tol
        if not k.any():
            break
        r = np.concatenate([np.array([p, (p + q) / 2]) if c else p[None] for p, q, c in zip(r, n, k)])
    return r


def _outward(r, dead):
    """Direction away from the sheet at every corner of a ring that has the sheet on its left, lengthened so that offsets stay parallel.
    dead: edges that continue in a neighbour. Their ends slide along them."""
    e = np.roll(r, -1, 0) - r
    e = e / np.maximum(np.linalg.norm(e, axis=1, keepdims=True), 1e-12)
    en = np.stack([e[:, 1], -e[:, 0]], 1)
    pe, pn, pd = np.roll(e, 1, 0), np.roll(en, 1, 0), np.roll(dead, 1)
    n = en + pn
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    n = n / np.clip((n * en).sum(1), .35, 1)[:, None]
    for on, d, m in ((pd & ~dead, pe, en), (~pd & dead, e, pn)):
        k = (d * m).sum(1)
        k = np.where(np.abs(k) < .3, np.copysign(.3, k), k)
        n = np.where(on[:, None], d / k[:, None], n)
    return np.where((pd & dead)[:, None], 0, n)


def _missing(T, loops, n):
    """Edges of the rings that no triangle uses."""
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1)
    have = set((e[:, 0] * n + e[:, 1]).tolist())
    out, o = [], 0
    for l in loops:
        k = len(l)
        i = np.arange(k)
        a, b = i + o, (i + 1) % k + o
        lo, hi = np.minimum(a, b), np.maximum(a, b)
        out.append(np.array([x not in have for x in (lo * n + hi).tolist()]))
        o += k
    return out


def _meet(r, lines):
    """Adds the points where lines cross a ring, so that a crease runs right up to the edge of the sheet."""
    if not len(lines):
        return r
    out = []
    n = np.roll(r, -1, 0)
    L = [LineString(l) for l in lines if len(l) > 1]
    for a, b in zip(r, n):
        out.append(a)
        e = LineString([a, b])
        d = b - a
        l2 = d @ d
        t = []
        for q in L:
            x = e.intersection(q)
            t += [((np.array([p.x, p.y]) - a) @ d) / l2 for p in getattr(x, 'geoms', [x]) if p.geom_type == 'Point'] if not x.is_empty else []
        k = np.sqrt(l2)
        last = 0.0
        for v in sorted(t):
            if (v - last) * k > .0025 and (1 - v) * k > .0025:
                out.append(a + d * v)
                last = v
    return np.array(out)


def triangulate(rings, step, feats=(), dense=(), lines=(), fn=None):
    """Triangles inside closed rings (first one is the outline). Points of the rings stay as they are.
    lines: pressed lines, the regular grid keeps away from them. fn: the surface, for more points where it bends."""
    s = np.array(step, float)
    q = Polygon(rings[0], rings[1:])
    if not q.is_valid:
        q = q.buffer(0)
    B = np.concatenate(rings)
    lo, hi = B.min(0), B.max(0)
    pts = []
    for f in feats:
        pts.append(np.asarray(f, float))
    for cu, cv, ru, rv, st in dense:
        u, v = np.meshgrid(np.arange(cu - ru, cu + ru + st / 2, st), np.arange(cv - rv, cv + rv + st / 2, st))
        d = np.stack([u.ravel(), v.ravel()], 1)
        pts.append(d[((d[:, 0] - cu) / ru) ** 2 + ((d[:, 1] - cv) / rv) ** 2 < 1.05])
    F = np.concatenate(pts) if pts else np.zeros((0, 2))
    nu, nv = max(1, int(np.ceil((hi[0] - lo[0]) / s[0]))), max(1, int(np.ceil((hi[1] - lo[1]) / s[1])))
    gu, gv = np.meshgrid(np.linspace(lo[0], hi[0], nu + 1), np.linspace(lo[1], hi[1], nv + 1))
    G = np.stack([gu.ravel(), gv.ravel()], 1)
    if fn is not None and nu > 1:
        # Rows of extra points between two columns where the sheet leaves the straight line.
        for _ in range(3):
            c = np.unique(G[:, 0])
            a, b = c[:-1], c[1:]
            v = np.linspace(lo[1], hi[1], 5)
            A, B_, C = (fn(np.stack([np.repeat(x, 5), np.tile(v, len(a))], 1)) for x in (a, b, (a + b) / 2))
            bad = np.linalg.norm((A + B_) / 2 - C, axis=1).reshape(-1, 5).max(1) > .0022
            if not bad.any():
                break
            m = ((a + b) / 2)[bad]
            G = np.concatenate([G, np.stack(np.meshgrid(m, np.linspace(lo[1], hi[1], nv + 1)), -1).reshape(-1, 2)])
    # Feature points come first, the regular grid keeps away from them and from the border.
    segs = np.concatenate([np.concatenate([r[:, None], np.roll(r, -1, 0)[:, None]], 1) for r in rings])
    tree = shapely.STRtree(shapely.linestrings(segs / s))

    def far(P, k):
        if not len(P):
            return np.zeros(0, bool)
        g = shapely.points(P / s)
        i, d = tree.query_nearest(g, return_distance=True, all_matches=False)
        o = np.empty(len(P))
        o[i[0]] = d
        return o > k
    if len(F):
        F = F[shapely.contains_xy(q, F[:, 0], F[:, 1])]
        F = F[far(F, .12)]
    if len(G):
        G = G[shapely.contains_xy(q, G[:, 0], G[:, 1])]
        G = G[far(G, .45)]
        if len(F) and len(G):
            G = G[cKDTree(F / s).query(G / s)[0] > .40]
        if len(lines) and len(G):
            g = shapely.multilinestrings([shapely.linestrings(np.asarray(l) / s) for l in lines if len(l) > 1])
            G = G[shapely.distance(g, shapely.points(G / s)) > .42]
    P = np.concatenate([B, F, G])
    # A tiny shake keeps the regular grid from being ambiguous. The rings are kept as edges in any case.
    J = P / s
    J[len(B):] += np.random.default_rng(5).uniform(-1e-4, 1e-4, (len(P) - len(B), 2))
    e, o = [], 0
    for r in rings:
        k = np.arange(len(r))
        e += np.stack([k + o, (k + 1) % len(r) + o], 1).tolist()
        o += len(r)
    v, _, f, ov, _, _ = delaunay_2d_cdt([Vector(x) for x in J.tolist()], e, [], 0, 1e-6, True)
    at = np.empty(len(v), int)
    extra = []
    for i, w in enumerate(ov):
        if w:
            at[i] = min(w)
        else:
            at[i] = len(P) + len(extra)
            extra.append(np.array(v[i]) * s)
    if extra:
        P = np.concatenate([P, np.array(extra)])
    T = at[np.array(f, int).reshape(-1, 3)]
    T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
    c = P[T].mean(1)
    a = np.cross(np.append(P[T[:, 1]] - P[T[:, 0]], np.zeros((len(T), 1)), 1), np.append(P[T[:, 2]] - P[T[:, 0]], np.zeros((len(T), 1)), 1))[:, 2] / 2
    ok = shapely.contains_xy(q, c[:, 0], c[:, 1]) & (np.abs(a) > 1e-9)
    T, a = T[ok], a[ok]
    T[a < 0] = T[a < 0][:, ::-1]
    return P, T


def lift(fn, q, out=None, h=4e-4):
    """Points on a surface, the normal and the direction in space of an outward direction in the drawing.
    fn.flip: the drawing is seen from behind, as on the skin, where u runs to the rear."""
    P = fn(q)
    du = fn(q + [h, 0]) - fn(q - [h, 0])
    dv = fn(q + [0, h]) - fn(q - [0, h])
    n = np.cross(du, dv)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-15)
    if getattr(fn, 'flip', False):
        n = -n
    if out is None:
        return P, n, None
    o = du * out[:, :1] + dv * out[:, 1:]
    o -= n * (o * n).sum(1, keepdims=True)
    o /= np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-15)
    return P, n, o


def panel(mesh, fn, shape, mat, step=(.09, .04), rim=RIM, feats=(), dense=(), mirror=True, mid=None, seam=None, pts=(), group='body', lods=(0, 1, 2), flip=False, drop=0.0, uv=None, line=True, coarse=None, occ=1.0):
    """A sheet on the surface fn(u, v) -> x, y, z. shape: polygon in (u, v), its edges are the middle of the gaps.
    mid: value of u on the middle plane of the car, where the mirrored half continues. seam: points on edges where another sheet continues.
    drop: how far below the surface."""
    sg = -1.0 if flip else 1.0
    turned = flip != getattr(fn, 'flip', False)
    so = -1.0 if turned else 1.0
    tree = None if seam is None else LineString(np.asarray(seam, float))
    on = lambda r: shapely.distance(tree, shapely.points(r)) < 1e-6

    def held(r):
        h = np.zeros(len(r), bool) if mid is None else np.abs(r[:, 0] - mid) < 1e-6
        return h if tree is None else h | on(r)

    def dead_edges(r):
        d = np.zeros(len(r), bool)
        n = np.roll(r, -1, 0)
        if mid is not None:
            h = np.abs(r[:, 0] - mid) < 1e-6
            d |= h & np.roll(h, -1)
        if tree is not None:
            d |= on(r) & on(n) & on((r + n) / 2)
        return d
    for g in polys(shape):
        g = shapely.geometry.polygon.orient(g, so)
        base = [_meet(np.asarray(r.coords)[:-1], feats) for r in [g.exterior, *g.interiors]]
        for lod in lods:
            st = step if lod == 0 else (coarse[lod - 1] if coarse else (step[0] * 2.1, step[1] * 2.2) if lod == 1 else (step[0] * 6, step[1] * 6))
            R = [_densify(r if lod == 0 else _thin(r, .0025 if lod == 1 else .012, held(r), lod), st) for r in base]
            R = [_follow(fn, r, (.0009, .0035, .012)[lod]) for r in R if len(r) > 2]
            if not R:
                continue
            strips, inner = [], R
            if lod == 0 and rim:
                inner = []
                for r in R:
                    dead = dead_edges(r)
                    w = _outward(r, dead) * so
                    l = np.maximum(np.linalg.norm(w, axis=1, keepdims=True), 1e-9)
                    # Offsets are lengths on the real surface, not in the drawing.
                    d = np.linalg.norm(fn(r + w / l * 4e-4) - fn(r - w / l * 4e-4), axis=1, keepdims=True) / 8e-4
                    w = w / np.maximum(d, .05)
                    loops = [r - w * e[0] for e in rim]
                    inner.append(loops[0])
                    strips.append((r, w, dead, loops))
            P2, T = triangulate(inner, st, [*feats, *pts] if lod < 2 else (), dense if lod == 0 else (), feats if lod < 2 else (), fn if lod == 0 else None)
            lost = _missing(T, inner, len(P2))
            if lod < 2 and sum(int(l.sum()) for l in lost) > 2:
                print('  open edges in a panel of', mat, [int(l.sum()) for l in lost], np.round(inner[0].mean(0), 2), len(inner[0]))
            P, N, _ = lift(fn, P2)
            N = N * sg
            P = P - N * drop
            if turned:
                T = T[:, ::-1]
            mesh.add(group, (lod,), P, N, T, mat, occ, None if uv is None else uv(P2, P), mirror)
            for r, w, dead, loops in strips:
                k = len(r)
                rows = []
                for (inset, dp, tilt, lt), l in zip(rim, loops):
                    p, n, o = lift(fn, l, w)
                    n = n * sg
                    a = np.radians(tilt)
                    rows.append((p - n * (dp + drop), n * np.cos(a) + o * np.sin(a), np.full(k, lt * occ), None if uv is None else uv(l, p)))
                p, n, a = (np.concatenate([q[i] for q in rows]) for i in range(3))
                i = np.arange(k)
                j = (i + 1) % k
                keep = ~dead
                T = []
                for m_ in range(len(rows) - 1):
                    x, y = m_ * k, (m_ + 1) * k
                    T += [np.stack([x + i, y + i, y + j], 1)[keep], np.stack([x + i, y + j, x + j], 1)[keep]]
                T = np.concatenate(T)
                mesh.add(group, (0,), p, n, T, mat, a, None if uv is None else np.concatenate([q[3] for q in rows]), mirror)
            if lod == 1 and rim is RIM and line:
                for r in R:
                    d = dead_edges(r)
                    stripe(mesh, fn, np.vstack([r, r[:1]]), mat, .011, .0012 - drop, group, (1,), mirror, sg, ~d, .22 * occ)


def _thin(r, tol, held, lod):
    """Leaves out points that hardly matter. Points on a seam stay the same for both neighbours."""
    if not held.any():
        q = np.asarray(LineString(np.vstack([r, r[:1]])).simplify(tol).coords)[:-1]
        return q if len(q) > 2 else r
    k = int(np.argmax(held & ~np.roll(held, 1)))
    r, held = np.roll(r, -k, 0), np.roll(held, -k)
    out, i, n = [], 0, len(r)
    while i < n:
        j = i
        while j < n and held[j] == held[i]:
            j += 1
        if held[i]:
            q = r[i:j]
            out.append(q)
        else:
            q = np.vstack([r[i - 1], r[i:j], r[j % n]])
            out.append(np.asarray(LineString(q).simplify(tol).coords)[1:-1])
        i = j
    return np.concatenate([o for o in out if len(o)])


def stripe(mesh, fn, line, mat, width, up, group='body', lods=(0,), mirror=True, sg=1.0, keep=None, occ=.5):
    """Flat line on a surface."""
    l = np.asarray(line, float)
    d = np.gradient(l, axis=0)
    w = np.stack([d[:, 1], -d[:, 0]], 1) / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-12) * width / 2
    a, n, _ = lift(fn, l + w)
    b, n2, _ = lift(fn, l - w)
    k = len(l)
    i = np.arange(k - 1)
    if keep is not None:
        i = i[keep[:k - 1]]
    if not len(i):
        return
    P, N = np.concatenate([a + n * sg * up, b + n2 * sg * up]), np.concatenate([n, n2]) * sg
    T = np.concatenate([np.stack([i, i + 1, i + 1 + k], 1), np.stack([i, i + 1 + k, i + k], 1)])
    c = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    bad = (c * N[T[:, 0]]).sum(1) < 0
    T[bad] = T[bad][:, ::-1]
    mesh.add(group, lods, P, N, T, mat, occ, None, mirror)


# ---------------------------------------------------------------- solids
def autosmooth(P, T, angle=40):
    """Splits corners where faces meet at a sharp angle. Returns points, normals, triangles."""
    P, T = np.asarray(P, float), np.asarray(T, int)
    _, inv = np.unique(np.round(P * 1e5).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    W = inv[T]
    ok = (W[:, 0] != W[:, 1]) & (W[:, 1] != W[:, 2]) & (W[:, 0] != W[:, 2])
    T, W = T[ok], W[ok]
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    ar = np.linalg.norm(fn, axis=1)
    ok = ar > 1e-12
    T, W, fn, ar = T[ok], W[ok], fn[ok], ar[ok]
    un = fn / ar[:, None]
    # Weight by the angle at the corner, so that long triangles do not pull the normal.
    ang = np.empty((len(T), 3))
    for k in range(3):
        a, b = P[T[:, (k + 1) % 3]] - P[T[:, k]], P[T[:, (k + 2) % 3]] - P[T[:, k]]
        ang[:, k] = np.arccos(np.clip((a * b).sum(1) / np.maximum(np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1), 1e-15), -1, 1))
    cv, cf, ca = W.ravel(), np.repeat(np.arange(len(T)), 3), ang.ravel()
    order = np.argsort(cv, kind='stable')
    start = np.searchsorted(cv[order], np.arange(cv.max() + 2))
    cnt = np.diff(start)
    N = np.zeros((len(cv), 3))
    c = np.cos(np.radians(angle))
    for v in np.unique(cnt[cnt > 0]):
        vs = np.where(cnt == v)[0]
        ix = order[start[vs][:, None] + np.arange(v)]
        f = cf[ix]
        n = un[f]
        d = np.einsum('vik,vjk->vij', n, n) > c
        N[ix] = np.einsum('vij,vj,vjk->vik', d, ca[ix], n)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    return P[T.ravel()], N, np.arange(len(T) * 3).reshape(-1, 3)


def solid(mesh, P, T, mat, group='body', lods=(0, 1), angle=40, mirror=False, occ=1.0, uv=None, at=None):
    if at is not None:
        P = move(P, at)
    p, n, t = autosmooth(P, T, angle)
    mesh.add(group, lods, p, n, t, mat, occ, None if uv is None else np.asarray(uv)[np.asarray(T).ravel()] if len(p) == np.asarray(T).size else None, mirror)


def move(P, m):
    m = np.asarray(m, float)
    return np.asarray(P, float) @ m[:3, :3].T + m[:3, 3]


def pose(at=(0, 0, 0), rx=0.0, ry=0.0, rz=0.0, scale=1.0):
    """Turn about x, then y, then z in degrees, then move."""
    a, b, c = np.radians([rx, ry, rz])
    X = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Y = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    Z = np.array([[np.cos(c), -np.sin(c), 0], [np.sin(c), np.cos(c), 0], [0, 0, 1]])
    m = np.eye(4)
    m[:3, :3] = Z @ Y @ X * scale
    m[:3, 3] = at
    return m


def rbox(size, r=.01, k=2, bend=None):
    """Box with round edges and corners. bend: function on its points."""
    h = np.array(size, float) / 2
    r = min(r, h.min() * .999)
    t = np.tan(np.radians(np.linspace(-45, 0, k + 1)))
    a = np.concatenate([t, -t[::-1]])
    s = np.concatenate([-np.ones(k + 1), np.ones(k + 1)])
    P, T, o = [], [], 0
    m = len(a)
    for ax in range(3):
        for sg in (-1, 1):
            u, v = np.meshgrid(a, a, indexing='ij')
            su, sv = np.meshgrid(s, s, indexing='ij')
            n = np.zeros((m * m, 3))
            c = np.zeros((m * m, 3))
            i, j = (ax + 1) % 3, (ax + 2) % 3
            n[:, ax], n[:, i], n[:, j] = sg, u.ravel(), v.ravel()
            c[:, ax], c[:, i], c[:, j] = sg * (h[ax] - r), su.ravel() * (h[i] - r), sv.ravel() * (h[j] - r)
            n /= np.linalg.norm(n, axis=1, keepdims=True)
            P.append(c + n * r)
            g = np.arange(m * m).reshape(m, m)
            q = np.stack([g[:-1, :-1], g[1:, :-1], g[1:, 1:], g[:-1, 1:]], -1).reshape(-1, 4)
            tr = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
            T.append((tr if sg > 0 else tr[:, ::-1]) + o)
            o += m * m
    P, T = np.concatenate(P), np.concatenate(T)
    return (P if bend is None else bend(P)), T


def box(mesh, size, r, mat, at=None, lods=(0, 1), mirror=False, occ=1.0, k=2, bend=None, angle=45):
    """Rounded box in the detail that each level needs."""
    for l in lods:
        P, T = rbox(size, r, max(1, k - l) if l < 2 else 1, bend) if l < 2 else rbox(size, min(size) * .02, 1, bend)
        solid(mesh, P, T, mat, 'body', (l,), angle, mirror, occ, at=at)


def loft(rows, closed=True, caps=(True, True)):
    """Skin over rows of points with equal counts."""
    R = np.asarray(rows, float)
    m, k = R.shape[:2]
    P = R.reshape(-1, 3)
    i, j = np.meshgrid(np.arange(m - 1), np.arange(k if closed else k - 1), indexing='ij')
    i, j = i.ravel(), j.ravel()
    j2 = (j + 1) % k
    T = [np.stack([i * k + j, i * k + j2, (i + 1) * k + j2], 1), np.stack([i * k + j, (i + 1) * k + j2, (i + 1) * k + j], 1)]
    for on, row, sg in ((caps[0], 0, 1), (caps[1], m - 1, -1)):
        if on and closed:
            # A fan from the middle keeps caps of any shape clean.
            c = len(P)
            P = np.vstack([P, R[row].mean(0)])
            q = np.arange(k)
            t = np.stack([np.full(k, c), row * k + (q + 1) % k, row * k + q], 1)
            T.append(t if sg > 0 else t[:, ::-1])
    return P, np.concatenate(T)


def outside(P, T):
    """Turns all faces of a closed shape outwards."""
    v = np.einsum('ij,ij->i', P[T[:, 0]], np.cross(P[T[:, 1]], P[T[:, 2]])).sum()
    return T[:, ::-1] if v < 0 else T


def sweep(path, prof, up=(0, 0, 1), closed=True, caps=(True, True), scale=None, loop=False):
    """Profile (a, b) carried along a path. a points to the side, b along `up`."""
    path = np.asarray(path, float)
    prof = np.asarray(prof, float)
    d = np.gradient(path, axis=0) if not loop else np.roll(path, -1, 0) - np.roll(path, 1, 0)
    d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-12)
    u = np.broadcast_to(np.asarray(up, float), path.shape)
    a = np.cross(d, u)
    a /= np.maximum(np.linalg.norm(a, axis=1, keepdims=True), 1e-12)
    b = np.cross(a, d)
    k = np.ones(len(path)) if scale is None else np.asarray(scale, float)
    rows = path[:, None] + a[:, None] * (prof[None, :, :1] * k[:, None, None]) + b[:, None] * (prof[None, :, 1:] * k[:, None, None])
    if loop:
        rows = np.concatenate([rows, rows[:1]])
        caps = (False, False)
    P, T = loft(rows, closed, caps)
    return P, outside(P, T) if closed else T


def tube(path, r, n=8, **k):
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    p = np.asarray(path, float)
    up = (0, 0, 1) if np.ptp(p[:, 2]) < .7 * np.linalg.norm(np.ptp(p, axis=0)) else (0, 1, 0)
    return sweep(p, np.stack([np.cos(t), np.sin(t)], 1) * r, up=k.pop('up', up), **k)


def lathe(prof, n=32, axis='x', a0=0.0, a1=360.0):
    """Profile (place on the axis, radius) turned around it. Closed profiles need equal ends."""
    pr = np.asarray(prof, float)
    full = a1 - a0 >= 360
    t = np.radians(np.linspace(a0, a1, n + 1))
    rows = []
    for w in t:
        x, c, s = pr[:, 0], pr[:, 1] * np.cos(w), pr[:, 1] * np.sin(w)
        rows.append(np.stack({'x': (x, c, s), 'y': (s, x, c), 'z': (c, s, x)}[axis], 1))
    if full:
        rows[-1] = rows[0]
    P, T = loft(rows, False)
    return P, T


def extrude(shape, z0, z1, place=None):
    """Plate from a polygon in (u, v) between two heights."""
    P, T, o = [], [], 0
    for g in polys(shape):
        g = shapely.geometry.polygon.orient(g, 1.0)
        R = [np.asarray(r.coords)[:-1] for r in [g.exterior, *g.interiors]]
        p, t = triangulate(R, (9, 9))
        k = len(p)
        P += [np.append(p, np.full((k, 1), z0), 1), np.append(p, np.full((k, 1), z1), 1)]
        T += [t[:, ::-1] + o, t + o + k]
        o += 2 * k
        for r in R:
            m = len(r)
            P += [np.append(r, np.full((m, 1), z0), 1), np.append(r, np.full((m, 1), z1), 1)]
            i = np.arange(m)
            j = (i + 1) % m
            T += [np.stack([i, j, j + m], 1) + o, np.stack([i, j + m, i + m], 1) + o]
            o += 2 * m
    P, T = np.concatenate(P), np.concatenate(T)
    return (P if place is None else move(P, place)), T


# ---------------------------------------------------------------- outline of a body seen from above
class Skin:
    """Outer skin that runs from the middle of the front around the corner, along the side and around the rear corner to the middle of the rear.
    s: length along that line, t: height. Offsets to the outside are blended by the direction a point faces."""

    flip = True

    def __init__(self, W, yf, yr, front, rear, bow_f, bow_r, bow_s, mid, off_f, off_s, off_r):
        def corner(a, b, e):
            w = np.linspace(0, np.pi / 2, 160)
            return a * np.sin(w) ** (2 / e), b * np.cos(w) ** (2 / e)
        fa, fb = corner(*front)
        ra, rb = corner(*rear)
        x = np.concatenate([np.linspace(0, W - front[0], 60)[:-1], W - front[0] + fa, np.full(300, W), W - rear[0] + ra[::-1], np.linspace(W - rear[0], 0, 60)[1:]])
        y = np.concatenate([np.full(59, yf), yf - front[1] + fb, np.linspace(yf - front[1], yr + rear[1], 302)[1:-1], yr + rear[1] - rb[::-1], np.full(59, yr)])
        half = (yf - yr) / 2
        # The bow of front and rear fades out along the side, so that the outline never runs backwards.
        y = y - bow_f * (x / W) ** 2 * smooth(mid + .1, yf - .5, y) + bow_r * (x / W) ** 2 * (1 - smooth(yr + .5, mid - .1, y))
        x = x * (1 - bow_s * np.abs((y - mid) / half) ** 2.4)
        P = np.stack([x, y], 1)
        keep = np.append(True, np.linalg.norm(np.diff(P, axis=0), axis=1) > 1e-7)
        P = P[keep]
        s = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
        # Even steps, then a light smoothing so that bends begin softly.
        k = int(s[-1] / .004)
        q = np.linspace(0, s[-1], k + 1)
        P = np.stack([np.interp(q, s, P[:, i]) for i in (0, 1)], 1)
        full = np.concatenate([P[:0:-1] * [-1, 1], P, P[-2::-1] * [-1, 1]])
        g = np.exp(-.5 * (np.arange(-30, 31) / 11.0) ** 2)
        g /= g.sum()
        full = np.stack([np.convolve(np.pad(full[:, i], 30, mode='reflect', reflect_type='odd'), g, 'valid') for i in (0, 1)], 1)
        P = full[k:2 * k + 1]
        P[0, 0] = P[-1, 0] = 0
        s = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
        self.end = float(s[-1])
        ext = 60
        ss = np.concatenate([-s[ext:0:-1], s, 2 * s[-1] - s[-2:-ext - 2:-1]])
        PP = np.concatenate([P[ext:0:-1] * [-1, 1], P, P[-2:-ext - 2:-1] * [-1, 1]])
        self.c = CubicSpline(ss, PP)
        self.d = self.c.derivative()
        self.tab = (s, P)
        self.off_f, self.off_s, self.off_r = off_f, off_s, off_r
        self.feats = []
        i = int(np.argmax(P[:, 0]))
        self.side = i

    def base(self, s):
        c, d = self.c(s), self.d(s)
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        return c, np.stack([-d[:, 1], d[:, 0]], 1)

    def S(self, y):
        """Place on the side at length y."""
        s, P = self.tab
        i = np.argmax(P[:, 1] < P[:, 1].max() - .02)
        return np.interp(-np.asarray(y, float), -P[i:, 1], s[i:])

    def F(self, x):
        """Place on the front at distance x from the middle."""
        s, P = self.tab
        return np.interp(np.asarray(x, float), P[:self.side, 0], s[:self.side])

    def R(self, x):
        """Place on the rear at distance x from the middle."""
        s, P = self.tab
        return np.interp(-np.asarray(x, float), -P[self.side:, 0], s[self.side:])

    def off(self, s, z, c=None, n=None):
        if c is None:
            c, n = self.base(s)
        x, y = np.abs(c[:, 0]), c[:, 1]
        w = np.clip(n[:, 1], 0, 1) ** 2
        r = np.clip(-n[:, 1], 0, 1) ** 2
        o = w * self.off_f(x, z) + np.clip(1 - w - r, 0, 1) * self.off_s(y, z) + r * self.off_r(x, z)
        for f in self.feats:
            o = o + f(s, z, x, y)
        return o

    def __call__(self, q):
        s, z = q[:, 0], q[:, 1]
        c, n = self.base(s)
        o = self.off(s, z, c, n)
        return np.stack([c[:, 0] + n[:, 0] * o, c[:, 1] + n[:, 1] * o, z], 1)

    def over(self, top, d=.06, keep=None):
        """The same skin, bent over its upper edge into the surface z = top(x, y). Above the bend t goes on inwards along that surface."""
        L = 1.62 * d

        def edge(s, c, n):
            z = top(np.abs(c[:, 0]), c[:, 1])
            for _ in range(8):
                o = self.off(s, z, c, n)
                z = top(np.abs(c[:, 0] + n[:, 0] * o), c[:, 1] + n[:, 1] * o)
            return self.off(s, z, c, n), z

        def fn(q):
            s, t = q[:, 0], q[:, 1]
            c, n = self.base(s)
            o1, z1 = edge(s, c, n)
            za, ob = z1 - d, o1 - d
            at = lambda o: top(np.abs(c[:, 0] + n[:, 0] * o), c[:, 1] + n[:, 1] * o)
            u = np.clip((t - za) / L, 0, 1)
            oa, zb = self.off(s, za, c, n), at(ob)
            o = (1 - u) ** 2 * oa + 2 * u * (1 - u) * o1 + u * u * ob
            z = (1 - u) ** 2 * za + 2 * u * (1 - u) * z1 + u * u * zb
            low, high = t < za, t > za + L
            o = np.where(low, self.off(s, t, c, n), np.where(high, ob - (t - za - L), o))
            z = np.where(low, t, np.where(high, at(ob - (t - za - L)), z))
            return np.stack([c[:, 0] + n[:, 0] * o, c[:, 1] + n[:, 1] * o, z], 1)

        fn.flip = True

        def inv(p):
            """Places (s, t) of points (x, y) on the upper surface."""
            p = np.asarray(p, float).reshape(-1, 2)
            s, P = self.tab
            i = cKDTree(P).query(p)[1]
            sv = s[i]
            for _ in range(3):
                c, dd = self.c(sv), self.d(sv)
                sv = sv + ((p - c) * dd).sum(1) / (dd ** 2).sum(1)
            c, n = self.base(sv)
            o = ((p - c) * n).sum(1)
            o1, z1 = edge(sv, c, n)
            return np.stack([sv, z1 - d + L + (o1 - d - o)], 1)

        def flat(s):
            """t where the bend ends and the upper surface begins."""
            s = np.atleast_1d(np.asarray(s, float))
            c, n = self.base(s)
            return edge(s, c, n)[1] - d + L
        return fn, inv, flat


def table(ys, zs, rows):
    """Smooth offsets from a table. rows: one per height, columns along the car from the rear to the front."""
    f = RectBivariateSpline(zs, ys, np.array(rows, float), kx=3, ky=min(3, len(ys) - 1), s=0)
    return lambda y, z: f.ev(np.clip(z, zs[0], zs[-1]), np.clip(y, ys[0], ys[-1]))


def curve(xs, vs):
    f = CubicSpline(xs, vs, bc_type='natural')
    lo, hi = xs[0], xs[-1]

    def g(x):
        x = np.asarray(x, float)
        c = np.clip(x, lo, hi)
        return f(c) + (x - c) * np.where(x < lo, f(lo, 1), f(hi, 1))
    return g


def bridge(a, b, ta, tb, k=.55):
    """Round strip between two curves on two surfaces: a, b are rows of points, ta, tb the directions in which it leaves them.
    Returns a function on (place along the rows 0-1, 0-1 across)."""
    n = len(a)
    x = np.linspace(0, 1, n)
    d = np.linalg.norm(b - a, axis=1, keepdims=True)
    c1, c2 = a + ta * d * k, b - tb * d * k
    f = [CubicSpline(x, q) for q in (a, c1, c2, b)]

    def fn(q):
        w, u = np.clip(q[:, 0], -.02, 1.02), q[:, 1:2]
        A, B, C, D = (g(w) for g in f)
        return (1 - u) ** 3 * A + 3 * u * (1 - u) ** 2 * B + 3 * u * u * (1 - u) * C + u ** 3 * D
    return fn
