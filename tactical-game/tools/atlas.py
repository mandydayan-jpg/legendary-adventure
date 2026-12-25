"""Many meshes that share one picture: cuts them into islands, packs those by their true size, and gives every point of the picture its place on the surface.
All sizes in metres, v runs downwards in the picture like in the textures of the weapons."""
import numpy as np
from arms import corners, vertex_normals
from dress import parts
from texel import raster


def labels(f, uv):
    """Island of every face."""
    vi, _, q = corners(f, uv)
    return parts(q, len(vi))[q[:, 0]]


def size(v, f, uv):
    """Metres per unit of the picture, by the areas of the faces."""
    a = np.linalg.norm(np.cross(v[f[:, 2]] - v[f[:, 0]], v[f[:, 3]] - v[f[:, 1]]), axis=1).sum() / 2
    d1, d2 = uv[:, 2] - uv[:, 0], uv[:, 3] - uv[:, 1]
    b = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum() / 2
    return np.sqrt(a / max(b, 1e-12))


class Item:
    """One mesh of the picture. v, f: quads, uv: per corner in metres. l: per vertex (x, y, distance to the edge, height) in metres. near: mesh of the full level of detail, when the client gets another one."""

    def __init__(self, name, v, f, uv, kind, slot, part, l=None, w=None, key=None, dense=1.0, group=None, scale=False, turn=True):
        self.name, self.v, self.f, self.uv, self.kind, self.slot, self.part = name, np.asarray(v, float), np.asarray(f), np.array(uv, float), kind, slot, part
        self.l, self.w, self.dense, self.group = l, w, dense, group
        self.lab = labels(self.f, self.uv)
        if scale:
            for i in np.unique(self.lab):
                m = self.lab == i
                self.uv[m] *= size(self.v, self.f[m], self.uv[m])
        k = np.round(np.sort(self.uv.reshape(-1, 2) * 1e4, 0)).astype(np.int64)
        self.key = key or (name, self.uv.shape, hash(k.tobytes()))
        self.turn = turn
        self.n = vertex_normals(self.v, self.f)
        self.isl = []


def tight(p):
    """Turn that puts points into the smallest rectangle."""
    from scipy.spatial import ConvexHull
    try:
        h = p[ConvexHull(p).vertices]
    except Exception:
        return np.eye(2)
    best = (1e9, np.eye(2))
    d = np.roll(h, -1, 0) - h
    for a in np.unique(np.round(np.arctan2(d[:, 1], d[:, 0]) % (np.pi / 2), 3)):
        c, s = np.cos(a), np.sin(a)
        M = np.array([[c, s], [-s, c]])
        q = h @ M.T
        r = np.ptp(q, 0)
        if r[0] * r[1] < best[0] * .97:
            best = (r[0] * r[1], M)
    return best[1]


def skyline(sizes, W, H):
    """Places rectangles, largest first. Returns left and top of every one, turned or not, or None when they do not fit."""
    order = sorted(range(len(sizes)), key=lambda i: -max(sizes[i]))
    sky = [(0, 0, W)]
    out = [None] * len(sizes)
    for i in order:
        best = None
        for t in (0, 1):
            w, h = sizes[i][::-1] if t else sizes[i]
            for k in range(len(sky)):
                x = sky[k][0]
                if x + w > W:
                    break
                y, left, j = 0, w, k
                while left > 0:
                    y = max(y, sky[j][1])
                    left -= sky[j][2]
                    j += 1
                if y + h <= H and (best is None or (y + h, x) < best[0]):
                    best = ((y + h, x), x, y, w, h, t)
        if best is None:
            return None
        _, x, y, w, h, t = best
        out[i] = (x, y, t)
        new = []
        for a, b, c in sky:
            if a + c <= x or a >= x + w:
                new.append((a, b, c))
                continue
            if a < x:
                new.append((a, b, x - a))
            if a + c > x + w:
                new.append((x + w, b, a + c - x - w))
        new.append((x, y + h, w))
        new.sort()
        sky = []
        for s in new:
            if sky and sky[-1][1] == s[1] and sky[-1][0] + sky[-1][2] == s[0]:
                sky[-1] = (sky[-1][0], s[1], sky[-1][2] + s[2])
            else:
                sky.append(s)
    return out


def lay(items, W=2048, H=2048, pad=3, top=0, most=3000.0):
    """Finds the finest scale at which everything fits. Afterwards item.place(uv, label) turns metres into places of the picture. top: rows that stay free above."""
    first, todo = {}, []
    for it in items:
        it.first = first.setdefault(it.key, it)
        if it.first is it:
            it.isl = []
            for i in range(it.lab.max() + 1):
                p = it.uv[it.lab == i].reshape(-1, 2)
                M = tight(p) if it.turn else np.eye(2)
                q = p @ M.T
                it.isl.append(dict(M=M, lo=q.min(0), size=np.ptp(q, 0) * it.dense))
                todo.append(it.isl[-1])
    lo, hi, res = 100.0, most, None
    for _ in range(18):
        d = (lo + hi) / 2
        s = [(int(np.ceil(i['size'][0] * d)) + 2 * pad, int(np.ceil(i['size'][1] * d)) + 2 * pad) for i in todo]
        r = skyline(s, W, H - top)
        if r is None:
            hi = d
        else:
            lo, res = d, (d, r, s)
    d, r, s = res
    for i, (x, y, t), (w, h) in zip(todo, r, s):
        i.update(x=x + pad, y=y + pad + top, t=t, h=h - 2 * pad, d=d)
    used = sum(w * h for w, h in s) / (W * (H - top))
    print('  picture', len(todo), 'islands,', round(1000 / d, 2), 'mm per point,', round(used * 100), '% used', flush=True)
    return d


def place(it, uv, lab, W, H):
    """Metres of an item to places of the picture, 0..1."""
    src = it.first
    out = np.zeros(uv.shape)
    for k in np.unique(lab):
        i = src.isl[k]
        m = lab == k
        q = (uv[m] @ i['M'].T - i['lo']) * src.dense * i['d']
        if i['t']:
            q = np.stack([i['size'][1] * i['d'] - q[..., 1], q[..., 0]], -1)
        out[m] = q + [i['x'], i['y']]
    return out / [W, H]


def flat(f, x):
    """Quads to triangles, also what belongs to their corners."""
    return np.concatenate([x[:, [0, 1, 2]], x[:, [0, 2, 3]]]) if f is None else np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])


class Sheet:
    """What lies under every point of the picture: arrays over the points in use."""

    def __init__(self, W, H):
        self.W, self.H = W, H

    def last(self, x):
        """Values per vertex of the mesh added last, at its points."""
        return self.of(x)

    def add(self, it, uv, fields, low=None, corner=None):
        """uv: places of the corners of it.f. fields: name -> values per vertex, corner: per corner of the quads. low: (v, n, triangles, places) of the mesh that the client draws."""
        t3, tuv = flat(it.f, None), flat(None, uv)
        r, c, t, w = raster(tuv, self.W, self.H)
        k = lambda x: (x[t3[t]] * w.reshape(-1, 3, *[1] * (x.ndim - 1))).sum(1)
        self.of = k
        out = {n: k(np.asarray(x, float)) for n, x in fields.items()}
        for n, x in (corner or {}).items():
            out[n] = (flat(None, np.asarray(x, float))[t] * w[..., None]).sum(1)
        out['P'] = k(it.v)
        n = k(it.n)
        out['N'] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        v, g, lt, luv = low or (it.v, it.n, t3, tuv)
        if low:
            grid = np.full((self.H, self.W), -1, np.int32)
            gw = np.zeros((self.H, self.W, 3), np.float32)
            a, b, tt, ww = raster(luv, self.W, self.H)
            grid[a, b], gw[a, b] = tt, ww
            from scipy.ndimage import distance_transform_edt
            i0, i1 = max(r.min() - 2, 0), r.max() + 3
            j0, j1 = max(c.min() - 2, 0), c.max() + 3
            s = grid[i0:i1, j0:j1]
            q = distance_transform_edt(s < 0, return_distances=False, return_indices=True)
            y, x = q[0][r - i0, c - j0] + i0, q[1][r - i0, c - j0] + j0
            t2, w2 = grid[y, x], gw[y, x]
        else:
            t2, w2 = t, w
        G = (g[lt[t2]] * w2[..., None]).sum(1)
        out['G'] = G / np.maximum(np.linalg.norm(G, axis=1, keepdims=True), 1e-9)
        e1, e2 = v[lt[:, 1]] - v[lt[:, 0]], v[lt[:, 2]] - v[lt[:, 0]]
        q1, q2 = (luv[:, 1] - luv[:, 0]) * [self.W, self.H], (luv[:, 2] - luv[:, 0]) * [self.W, self.H]
        det = q1[:, 0] * q2[:, 1] - q1[:, 1] * q2[:, 0]
        det = np.where(np.abs(det) < 1e-9, 1e-9, det)
        out['Tu'] = ((e1 * q2[:, 1:2] - e2 * q1[:, 1:2]) / det[:, None])[t2]
        out['Tv'] = ((e2 * q1[:, 0:1] - e1 * q2[:, 0:1]) / det[:, None])[t2]
        return r, c, out
