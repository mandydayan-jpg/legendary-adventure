"""Signed distance to a weapon on a fine grid (metres, negative inside). Used to close hands around grips without cutting into them."""
import os
import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree


def _winding(V, F, lo, n, h, a):
    """Winding number on the grid from signed crossings along one axis."""
    b, c = (a + 1) % 3, (a + 2) % 3
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    N = np.cross(B - A, C - A)
    # A hair off the lattice, so that no ray runs exactly through an edge.
    ob, oc = lo[b] + h * .0137, lo[c] + h * .0071
    D = np.zeros((n[b], n[c], n[a] + 1), np.int32)
    lb = np.ceil((np.minimum(np.minimum(A[:, b], B[:, b]), C[:, b]) - ob) / h).astype(int).clip(0)
    hb = np.floor((np.maximum(np.maximum(A[:, b], B[:, b]), C[:, b]) - ob) / h).astype(int).clip(None, n[b] - 1)
    lc = np.ceil((np.minimum(np.minimum(A[:, c], B[:, c]), C[:, c]) - oc) / h).astype(int).clip(0)
    hc = np.floor((np.maximum(np.maximum(A[:, c], B[:, c]), C[:, c]) - oc) / h).astype(int).clip(None, n[c] - 1)
    for i in np.nonzero((hb >= lb) & (hc >= lc) & (np.abs(N[:, a]) > 1e-14))[0]:
        ib, ic = np.meshgrid(np.arange(lb[i], hb[i] + 1), np.arange(lc[i], hc[i] + 1), indexing='ij')
        pb, pc = ob + ib * h, oc + ic * h
        p, q, r = A[i], B[i], C[i]
        d = (q[b] - p[b]) * (r[c] - p[c]) - (q[c] - p[c]) * (r[b] - p[b])
        u = ((pb - p[b]) * (r[c] - p[c]) - (pc - p[c]) * (r[b] - p[b])) / d
        v = ((q[b] - p[b]) * (pc - p[c]) - (q[c] - p[c]) * (pb - p[b])) / d
        k = (u >= 0) & (v >= 0) & (u + v <= 1)
        if not k.any():
            continue
        x = p[a] + u[k] * (q[a] - p[a]) + v[k] * (r[a] - p[a])
        j = np.ceil((x - lo[a]) / h).astype(int)
        ok = j <= n[a]
        np.add.at(D, (ib[k][ok], ic[k][ok], j[ok].clip(0)), -1 if N[i, a] > 0 else 1)
    w = np.cumsum(D, 2)[:, :, :-1]
    return np.moveaxis(w, (0, 1, 2), (b, c, a))


def samples(V, F, step):
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    area = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2
    k = np.maximum(1, np.ceil(area / step ** 2 * 1.6)).astype(int)
    i = np.repeat(np.arange(len(F)), k)
    rng = np.random.default_rng(1)
    r1, r2 = np.sqrt(rng.random(len(i))), rng.random(len(i))
    return A[i] * (1 - r1)[:, None] + B[i] * (r1 * (1 - r2))[:, None] + C[i] * (r1 * r2)[:, None]


class Field:
    """Distances are exact up to FAR, everything beyond counts as FAR."""
    FAR = .03

    def __init__(self, V, F, lo, hi, h=.002, cache=None):
        self.lo, self.h = np.asarray(lo, float), h
        if cache and os.path.exists(cache):
            z = np.load(cache)
            if z['key'].tolist() == [*lo, *hi, h, len(F), float(V.sum())]:
                self.d = z['d']
                return
        n = np.ceil((np.asarray(hi) - self.lo) / h).astype(int) + 1
        if not len(F):
            self.d = np.full(n, self.FAR, np.float32)
            return
        near = ((V[F].max(1) > self.lo - .02) & (V[F].min(1) < np.asarray(hi) + .02)).all(1)
        tree = cKDTree(samples(V, F[near], .001))
        w = np.median([_winding(V, F, self.lo, n, h, a) for a in range(3)], 0)
        g = np.stack(np.meshgrid(*[self.lo[i] + np.arange(n[i]) * h for i in range(3)], indexing='ij'), -1)
        d, _ = tree.query(g.reshape(-1, 3), workers=4, distance_upper_bound=self.FAR)
        self.d = (np.where(w >= 1, -1, 1) * np.minimum(d, self.FAR).reshape(n)).astype(np.float32)
        if cache:
            os.makedirs(os.path.dirname(cache), exist_ok=True)
            np.savez(cache, d=self.d, key=np.array([*lo, *hi, h, len(F), float(V.sum())]))

    def fill(self, f):
        """Closes hollows that a hand would not enter. f gives the distance to a simple solid."""
        g = np.stack(np.meshgrid(*[self.lo[i] + np.arange(self.d.shape[i]) * self.h for i in range(3)], indexing='ij'), -1)
        self.d = np.minimum(self.d, f(g)).astype(np.float32)
        return self

    def box(self, lo, hi, r=.004):
        """Rounded box."""
        c, e = (np.asarray(lo) + hi) / 2, (np.asarray(hi) - lo) / 2 - r

        def f(g):
            q = np.abs(g - c) - e
            return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r
        return self.fill(f)

    def tube(self, x, y, r, z0, z1):
        """Cylinder along the bore."""
        return self.fill(lambda g: np.maximum(np.hypot(g[..., 0] - x, g[..., 1] - y) - r, np.abs(g[..., 2] - (z0 + z1) / 2) - (z1 - z0) / 2))

    def __call__(self, p):
        """Outside the grid counts as far away."""
        q = (np.asarray(p, float).reshape(-1, 3) - self.lo) / self.h
        return map_coordinates(self.d, q.T, order=1, mode='constant', cval=self.FAR).reshape(np.shape(p)[:-1])

    def grad(self, p, e=.0015):
        p = np.asarray(p, float)
        g = np.stack([self(p + d) - self(p - d) for d in np.eye(3) * e], -1)
        return g / np.maximum(np.linalg.norm(g, axis=-1, keepdims=True), 1e-9)


def closed_only(p, f):
    """Leaves out plates and signs that have no inside, the count of crossings would go wrong behind them."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, w = np.unique(np.round(p / 2e-5).astype(np.int64), axis=0, return_inverse=True)
    t = w.ravel()[f]
    t, f = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])], f[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    n = int(t.max()) + 1
    _, c = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)), False)
    k, m = np.unique(np.sort(e, 1), axis=0, return_counts=True)
    bad = np.unique(c[k[m != 2, 0]])
    return f[~np.isin(c[t[:, 0]], bad)]


def weapon(parts, mirror=False):
    """parts: 'file:part'. Everything is already in the space of the weapon."""
    files, V, F, o = {}, [], [], 0
    out = f'{os.path.dirname(os.path.abspath(__file__))}/.cache/out'
    for q in parts:
        name, k = q.split(':')
        if name == 'wheel':
            # Steering wheel in its own axes: x right, y up in the plane of the rim, z towards the driver.
            a = np.load(f'{out}/cars/{k}_in_raw.npz')
            p, i = a['sw0_p'][:, [0, 2, 1]].astype(float) * [1, 1, -1], a['sw0_t'].reshape(-1, 3).astype(int)
            i = closed_only(p, i)
        else:
            a = files.setdefault(name, np.load(f'{out}/guns/{name}.npz'))
            p, i = a[f'{k}_pos'].astype(float), a[f'{k}_idx'].reshape(-1, 3).astype(int)
        V.append(p)
        F.append(i + o)
        o += len(p)
    if not V:
        return np.zeros((0, 3)), np.zeros((0, 3), int)
    V, F = np.concatenate(V), np.concatenate(F)
    if mirror:
        V, F = V * [-1, 1, 1], F[:, ::-1]
    return V, F
