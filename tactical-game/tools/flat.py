"""Faces that lie on the same plane are drawn at the same depth and flicker. This finds them and cuts away what is covered."""
import numpy as np

GAP = .0015     # closer than this counts as the same plane
WIDE = .003     # narrower strips are the seams that close the edges


def pairs(P, I):
    """Yields index pairs of triangles that face the same way, lie on one plane and overlap by more than WIDE in every direction."""
    A = P[I].astype(np.float64)
    n = np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0])
    l = np.linalg.norm(n, axis=1)
    ok = l > 1e-7
    n = n / np.maximum(l, 1e-12)[:, None]
    ax = np.abs(n).argmax(1)
    d = (n * A[:, 0]).sum(1)
    found = []
    q = np.round(n * 200).astype(int)
    key = np.concatenate([q, np.round(d / .004)[:, None].astype(int)], 1)
    for shift in (0, 1):
        k = key.copy()
        k[:, 3] = np.floor((d + shift * .002) / .004)
        _, g = np.unique(k, axis=0, return_inverse=True)
        g = g.reshape(-1)
        o = np.argsort(g, kind='stable')
        o = o[ok[o]]
        cut = np.nonzero(np.diff(g[o]))[0] + 1
        for t in np.split(o, cut):
            if len(t) < 2:
                continue
            a = ax[t[0]]
            uv = [i for i in range(3) if i != a]
            T = A[t][:, :, uv]
            lo, hi = T.min(1), T.max(1)
            s = np.argsort(lo[:, 0])
            t, T, lo, hi = t[s], T[s], lo[s], hi[s]
            # Sweep along the first axis.
            last = np.searchsorted(lo[:, 0], hi[:, 0] - WIDE, 'left')
            c = np.maximum(last - np.arange(len(t)) - 1, 0)
            if not c.sum():
                continue
            i = np.repeat(np.arange(len(t)), c)
            j = np.arange(len(i)) - np.repeat(np.cumsum(c) - c, c) + i + 1
            m = (lo[i, 1] < hi[j, 1] - WIDE) & (lo[j, 1] < hi[i, 1] - WIDE) & (np.abs(d[t[i]] - d[t[j]]) < GAP)
            i, j = i[m], j[m]
            deep = np.full(len(i), np.inf)
            for X, Y in ((i, j), (j, i)):
                for e in range(3):
                    v = T[X, (e + 1) % 3] - T[X, e]
                    w = np.stack([-v[:, 1], v[:, 0]], 1) / (np.linalg.norm(v, axis=1)[:, None] + 1e-12)
                    p, q_ = (T[X] * w[:, None]).sum(2), (T[Y] * w[:, None]).sum(2)
                    deep = np.minimum(deep, np.minimum(p.max(1), q_.max(1)) - np.maximum(p.min(1), q_.min(1)))
            m = deep > WIDE
            found.append(np.stack([t[i[m]], t[j[m]]], 1))
    r = np.concatenate(found) if found else np.zeros((0, 2), int)
    r = np.unique(np.sort(r, 1), axis=0)
    return r, n


def split(poly, a, b):
    """Convex polygon cut by the line a-b: what lies left of it, and the rest."""
    d = np.array([b[1] - a[1], a[0] - b[0]])
    d = d / (np.linalg.norm(d) + 1e-12)
    h = (poly - a) @ d
    left, right = [], []
    for i in range(len(poly)):
        p, q, u, v = poly[i], poly[(i + 1) % len(poly)], h[i], h[(i + 1) % len(poly)]
        if u <= 1e-6:
            left.append(p)
        if u >= -1e-6:
            right.append(p)
        if (u > 1e-6 and v < -1e-6) or (u < -1e-6 and v > 1e-6):
            m = p + (q - p) * (u / (u - v))
            left.append(m)
            right.append(m)
    return left, right


def area(p):
    x, y = np.asarray(p).T
    return abs((x * np.roll(y, -1) - np.roll(x, -1) * y).sum()) / 2


def without(poly, tri):
    """Convex polygon minus a triangle, as convex pieces."""
    if np.cross(np.append(tri[1] - tri[0], 0), np.append(tri[2] - tri[0], 0))[2] < 0:
        tri = tri[::-1]
    out = []
    for i in range(3):
        left, right = split(poly, tri[i], tri[(i + 1) % 3])
        if len(right) > 2 and area(right) > 1e-8:
            out.append(np.array(right))
        if len(left) < 3 or area(left) < 1e-8:
            return out
        poly = np.array(left)
    return out


def flatten(P, I, last=False):
    """Cuts every triangle by those that cover it on the same plane. The larger face stays, or with last=True the one that was added later.
    Returns the untouched triangles and, for the new ones, their corners as weights of an old triangle: [(old, [[w0, w1, w2], ...]), ...]."""
    r, n = pairs(P, I)
    if not len(r):
        return I, []
    # Faces: triangles that share corners.
    par = np.arange(len(P))
    for _ in range(12):
        m = par[I].min(1)
        for k in range(3):
            np.minimum.at(par, I[:, k], m)
        par = par[par]
    g = par[I[:, 0]]
    A = P[I].astype(np.float64)
    size = np.linalg.norm(np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]), axis=1) / 2
    # Only what looks the same way counts for the size of a face.
    key = np.concatenate([g[:, None], np.round(n * 50).astype(int)], 1)
    _, k = np.unique(key, axis=0, return_inverse=True)
    k = k.reshape(-1)
    whole = np.round(np.bincount(k, size)[k], 6)
    over = {}
    for a, b in r:
        if g[a] == g[b]:
            up = a if a > b else b
        elif last:
            up = a if g[a] > g[b] else b
        else:
            up = a if (whole[a], -g[a]) > (whole[b], -g[b]) else b
        over.setdefault(a if up == b else b, []).append(up)
    new = []
    for t, by in over.items():
        ax = [i for i in range(3) if i != int(np.abs(n[t]).argmax())]
        T = A[t][:, ax]
        left = [T]
        for q in by:
            left = [x for p in left for x in without(p, A[q][:, ax])]
        M = np.linalg.inv(np.concatenate([T, np.ones((3, 1))], 1).T)
        for p in left:
            w = (M @ np.concatenate([p, np.ones((len(p), 1))], 1).T).T
            # Back to the winding of the old triangle.
            s = np.cross(np.append(T[1] - T[0], 0), np.append(T[2] - T[0], 0))[2]
            q = np.cross(np.append(p[1] - p[0], 0), np.append(p[2] - p[0], 0))[2] if len(p) == 3 else sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))
            new.append((t, w if s * q > 0 else w[::-1]))
    return np.delete(I, list(over), 0), new
