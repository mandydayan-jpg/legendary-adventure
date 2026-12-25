"""Triangle soups with the vertex data of the level material, in game space: x east, y up, z south. No Blender needed."""
import json, math, os
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.environ.get('ASSET_CACHE', f'{HERE}/.cache')
OUT = f'{CACHE}/out'
LAYERS = json.load(open(f'{HERE}/layers.json'))['layers']
L = {l['id']: i for i, l in enumerate(LAYERS)}


def hexc(h):
    """sRGB hex to a linear tint."""
    c = np.array([(h >> s) & 255 for s in (16, 8, 0)], float) / 255
    return tuple(np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4))


class G:
    """Vertex: position, normal, uv in metres, layer, second layer + blend, tint, lightmap position (or NaN)."""

    def __init__(self):
        self.parts = []
        self.n = 0

    def add(self, P, N, U, I, layer, tint=(1, 1, 1), layer2=None, blend=0.0, lm=None):
        P = np.asarray(P, np.float32).reshape(-1, 3)
        k = len(P)
        N = np.broadcast_to(np.asarray(N, np.float32), (k, 3))
        U = np.asarray(U, np.float32).reshape(-1, 2)
        T = np.broadcast_to(np.asarray(tint, np.float32), (k, 3))
        B = np.broadcast_to(np.asarray(blend, np.float32), (k,))
        a = L[layer] if isinstance(layer, str) else layer
        b = a if layer2 is None else L[layer2] if isinstance(layer2, str) else layer2
        M = np.full((k, 2), np.nan, np.float32) if lm is None else np.asarray(lm, np.float32).reshape(-1, 2)
        self.parts.append((P, N, U, np.full(k, a, np.uint8), np.full(k, b, np.uint8), B, T, M, np.asarray(I, np.int64).reshape(-1, 3) + self.n))
        self.n += k
        return self

    def merged(self):
        if not self.parts:
            return None
        return [np.concatenate([p[i] for p in self.parts]) for i in range(9)]

    def flat(self, last=False):
        """The same mesh without doubled faces, see flat.py."""
        from flat import flatten
        q = self.merged()
        if q is None:
            return self
        P, N, U, A, B2, B, T, M, I = q
        keep, new = flatten(P, I, last)
        if not new:
            return self
        out = G()
        used, inv = np.unique(keep, return_inverse=True)
        add = [[] for _ in range(8)]
        idx, k = [], len(used)
        for t, w in new:
            c = I[t]
            for j, a in enumerate((P, N, U, A, B2, B, T, M)):
                add[j].append(np.full(len(w), a[c[0]], a.dtype) if j in (3, 4) else (w @ a[c]).astype(a.dtype))
            idx += [[k, k + i, k + i + 1] for i in range(1, len(w) - 1)]
            k += len(w)
        out.parts.append((*(np.concatenate([a[used], *v]) for a, v in zip((P, N, U, A, B2, B, T, M), add)), np.concatenate([inv.reshape(-1, 3), np.array(idx, np.int64)])))
        out.n = k
        return out

    # ------------------------------------------------------------ primitives
    def quad(self, a, b, c, d, layer, tint=(1, 1, 1), uv=None, **k):
        """Corners counter-clockwise seen from the front."""
        P = np.array([a, b, c, d], np.float32)
        n = np.cross(P[1] - P[0], P[2] - P[0])
        if not n.any():
            n = np.cross(P[2] - P[0], P[3] - P[0])
        n = n / (np.linalg.norm(n) + 1e-9)
        if uv is None:
            uv = boxuv(P, np.broadcast_to(n, (4, 3)))
        return self.add(P, n, uv, [[0, 1, 2], [0, 2, 3]], layer, tint, **k)

    def box(self, x0, y0, z0, x1, y1, z1, layer, tint=(1, 1, 1), skip='', **k):
        """skip: faces to leave out, any of w e d u n s (west, east, down, up, north, south)."""
        f = {
            'w': [(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)], 'e': [(x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1)],
            'd': [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], 'u': [(x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0)],
            'n': [(x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0)], 's': [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)],
        }
        for key, q in f.items():
            if key not in skip:
                self.quad(*q, layer, tint, **k)
        return self

    def obox(self, c, s, R, layer, tint=(1, 1, 1), skip='', **k):
        """Box of size s, turned by the matrix R, with uv in its own axes."""
        g = G().box(-s[0] / 2, -s[1] / 2, -s[2] / 2, s[0] / 2, s[1] / 2, s[2] / 2, layer, tint, skip, **k)
        return self.merge(g, R, c, jitter=True)

    def merge(self, g, R=None, t=(0, 0, 0), s=(1, 1, 1), jitter=False, tint=None):
        if not g.parts:
            return self
        P, N, U, A, B2, B, T, M, I = g.merged()
        s = np.asarray(s, np.float32)
        R = np.eye(3) if R is None else np.asarray(R)
        N = (N / s) @ R.T
        N = N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-9)
        P = (P * s) @ R.T + np.asarray(t)
        if jitter:
            U = U + np.asarray([t[0] + t[2] * .37, t[1] + t[2]]) % 7
        if tint is not None:
            T = T * np.asarray(tint)
        self.parts.append((P.astype(np.float32), N.astype(np.float32), U.astype(np.float32), A, B2, B, T.astype(np.float32), M, I + self.n))
        self.n += len(P)
        return self

    def tube(self, pts, r, n, layer, tint=(1, 1, 1), cap=False, **k):
        pts = np.asarray(pts, float)
        m = len(pts)
        r = np.broadcast_to(np.asarray(r, float), (m,))
        d = np.gradient(pts, axis=0) if m > 2 else np.repeat((pts[1] - pts[0])[None], 2, 0)
        d /= np.linalg.norm(d, axis=1, keepdims=True) + 1e-9
        ref = np.array([0, 1, 0]) if abs(d[0][1]) < .9 else np.array([1, 0, 0])
        P, N, U = [], [], []
        length = 0
        for i in range(m):
            x = np.cross(d[i], ref)
            x /= np.linalg.norm(x) + 1e-9
            y = np.cross(x, d[i])
            if i:
                length += np.linalg.norm(pts[i] - pts[i - 1])
            for j in range(n + 1):
                a = 2 * math.pi * j / n
                nn = x * math.cos(a) + y * math.sin(a)
                P.append(pts[i] + nn * r[i])
                N.append(nn)
                U.append((a * max(r[i], .03), length))
        I = []
        for i in range(m - 1):
            for j in range(n):
                p, q = i * (n + 1) + j, (i + 1) * (n + 1) + j
                I += [[p, q, p + 1], [p + 1, q, q + 1]]
        self.add(P, np.array(N), U, I, layer, tint, **k)
        if cap:
            for i, sg in ((0, -1), (m - 1, 1)):
                b = i * (n + 1)
                ring = np.array(P[b:b + n])
                idx = [[0, j, j + 1] if sg < 0 else [0, j + 1, j] for j in range(1, n - 1)]
                self.add(ring, d[i] * sg, boxuv(ring, np.broadcast_to(d[i], ring.shape)), idx, layer, tint, **k)
        return self

    def cyl(self, a, b, r0, r1=None, n=10, layer='concrete', tint=(1, 1, 1), cap=True, **k):
        return self.tube([a, b], [r0, r0 if r1 is None else r1], n, layer, tint, cap, **k)

    def lathe(self, prof, n, layer, tint=(1, 1, 1), c=(0, 0, 0), **k):
        """prof: (radius, height), bottom to top, outside. Smooth except where a point is doubled."""
        prof = np.asarray(prof, float)
        P, N, U, I = [], [], [], []
        base = 0
        run = [0]
        for i in range(1, len(prof)):
            if np.allclose(prof[i], prof[i - 1]):
                run.append(None)
            run.append(i)
        seg, cur = [], []
        for i in run:
            if i is None:
                seg.append(cur)
                cur = []
            else:
                cur.append(i)
        seg.append(cur)
        dist = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(prof, axis=0), axis=1))])
        for s in seg:
            if len(s) < 2:
                continue
            q = prof[s]
            t = np.gradient(q, axis=0)
            nr = np.stack([t[:, 1], -t[:, 0]], 1)
            nr /= np.linalg.norm(nr, axis=1, keepdims=True) + 1e-9
            for i in range(len(s)):
                for j in range(n + 1):
                    a = 2 * math.pi * j / n
                    P.append((c[0] + math.cos(a) * q[i, 0], c[1] + q[i, 1], c[2] - math.sin(a) * q[i, 0]))
                    N.append((math.cos(a) * nr[i, 0], nr[i, 1], -math.sin(a) * nr[i, 0]))
                    U.append((a * max(prof[:, 0].max(), .02), dist[s[i]]))
            for i in range(len(s) - 1):
                for j in range(n):
                    p0, p1 = base + i * (n + 1) + j, base + (i + 1) * (n + 1) + j
                    if q[i, 0] > 1e-5:
                        I.append([p0, p0 + 1, p1])
                    if q[i + 1, 0] > 1e-5:
                        I.append([p0 + 1, p1 + 1, p1])
            base += len(s) * (n + 1)
        return self.add(P, np.array(N), U, I, layer, tint, **k)

    def grid(self, H, x0, z0, dx, dz, layer, tint=(1, 1, 1), skirt=False, **k):
        """Height field H[iz, ix]."""
        nz, nx = H.shape
        gx, gz = np.meshgrid(np.arange(nx) * dx + x0, np.arange(nz) * dz + z0)
        P = np.stack([gx, H, gz], -1).reshape(-1, 3)
        hz, hx = np.gradient(H, dz, dx)
        N = np.stack([-hx, np.ones_like(H), -hz], -1).reshape(-1, 3)
        N /= np.linalg.norm(N, axis=1, keepdims=True)
        I = []
        for z in range(nz - 1):
            for x in range(nx - 1):
                a = z * nx + x
                I += [[a, a + nx, a + 1], [a + 1, a + nx, a + nx + 1]]
        return self.add(P, N, P[:, [0, 2]], I, layer, tint, **k)


def boxuv(P, N):
    P, N = np.asarray(P), np.abs(np.asarray(N))
    a = N.argmax(1)
    return np.where((a == 0)[:, None], P[:, [2, 1]], np.where((a == 1)[:, None], P[:, [0, 2]], P[:, [0, 1]]))


def rotm(rx=0, ry=0, rz=0):
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    X = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Y @ X @ Z


def chunk(rng, s, layer, tint=(1, 1, 1), n=11, flat=1.0, g=None, at=(0, 0, 0), R=None, **k):
    """Broken piece of masonry: convex hull of points on a box."""
    from scipy.spatial import ConvexHull
    p = rng.uniform(-.5, .5, (n, 3))
    ax = rng.integers(0, 3, n)
    p[np.arange(n), ax] = np.where(rng.random(n) < .5, -.5, .5) * rng.uniform(.75, 1, n)
    p *= np.asarray(s) * np.array([1, flat, 1])
    h = ConvexHull(p)
    g = g or G()
    R = rotm(*rng.uniform(-math.pi, math.pi, 3)) if R is None else R
    P, N, U, I = [], [], [], []
    for (a, b, c), eq in zip(h.simplices, h.equations):
        q = p[[a, b, c]]
        if np.dot(np.cross(q[1] - q[0], q[2] - q[0]), eq[:3]) < 0:
            q = q[[0, 2, 1]]
        m = len(P)
        uv = boxuv(q, np.repeat(eq[None, :3], 3, 0)) + rng.uniform(0, 2)
        P += list(q @ R.T + np.asarray(at))
        N += [eq[:3] @ R.T] * 3
        U += list(uv)
        I.append([m, m + 1, m + 2])
    return g.add(P, np.array(N), U, I, layer, tint, **k)


class Noise:
    """Smooth value noise in three dimensions, about 0..1."""

    def __init__(self, seed):
        self.t = np.random.default_rng(seed).random((32, 32, 32)).astype(np.float32)

    def __call__(self, P, scale=1.0, octaves=3):
        P = np.asarray(P, np.float64).reshape(-1, 3) * scale
        out = np.zeros(len(P))
        amp, tot = 1.0, 0.0
        for _ in range(octaves):
            i = np.floor(P).astype(int)
            f = P - i
            f = f * f * (3 - 2 * f)
            v = 0
            for dx in (0, 1):
                for dy in (0, 1):
                    for dz in (0, 1):
                        w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                        v = v + w * self.t[(i[:, 0] + dx) & 31, (i[:, 1] + dy) & 31, (i[:, 2] + dz) & 31]
            out += v * amp
            tot += amp
            amp *= .5
            P = P * 2.03 + 17.1
        return out / tot


class Atlas:
    """Skyline packer for lightmap rectangles."""

    def __init__(self, w):
        self.w = w
        self.sky = [[0, 0, w]]
        self.h = 0

    def put(self, w, h):
        best = None
        for i, (x, y, l) in enumerate(self.sky):
            if x + w > self.w:
                continue
            j, top, rest = i, y, w
            while rest > 0:
                top = max(top, self.sky[j][1])
                rest -= self.sky[j][2]
                j += 1
            if best is None or (top + h, x) < best[:2]:
                best = (top + h, x, top, i)
        _, x, y, i = best
        new = [[x, y + h, w]]
        k = i
        while k < len(self.sky) and self.sky[k][0] + self.sky[k][2] <= x + w:
            k += 1
        tail = []
        if k < len(self.sky) and self.sky[k][0] < x + w:
            sx, sy, sl = self.sky[k]
            tail = [[x + w, sy, sx + sl - x - w]]
            k += 1
        self.sky[i:k] = new + tail
        m = [self.sky[0]]
        for s in self.sky[1:]:
            if s[1] == m[-1][1]:
                m[-1][2] += s[2]
            else:
                m.append(s)
        self.sky = m
        self.h = max(self.h, y + h)
        return x, y
