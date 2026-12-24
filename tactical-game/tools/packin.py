"""Light and packing of the cabins: python packin.py [name ...] -> public/assets/cars/<name>_in.bin
Every place inside knows how much of the light around the car reaches it from six sides through the windows, once directly and once thrown back by the lining.
The game multiplies this with the light at the place where the car stands, so the cabin fits its surroundings without being baked again."""
import json
import os
import sys
import time
from multiprocessing import Pool
import numpy as np
import bpy  # noqa: F401  brings mathutils
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from pack import container
from carkit import GLASS, M, MATS
from cabinkit import CM, CMATS
from packcars import DST, SRC, UNIT, UV, game

# Rough brightness of the materials for light that is thrown back, and share of light that the panes let through.
GREY = dict(satin=.35, liner=.36, pillar=.27, stitch=.3, chrome=.5, paint=.35, lamp=.6, mirror=.5, icon=.05, fabric=.06, buckle=.1)
PANE = {M['screen']: .80, M['pane']: .74, M['glass']: .42}


def turned(lean):
    a = np.radians(-lean)
    return np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])


class Cabin:
    """Everything that stops light in and around the cabin."""

    def __init__(self, name):
        o, i = np.load(f'{SRC}/{name}_raw.npz'), np.load(f'{SRC}/{name}_in_raw.npz')
        self.info = json.load(open(f'{SRC}/{name}_in.json'))
        self.H = turned(self.info['lean']), np.array(self.info['hub'])
        V, F, G, base = [], [], [], 0
        for z, keys, names in ((o, ('body0', 'door0'), MATS), (i, ('body0', 'door0', 'sw0', 'lever0'), CMATS)):
            for k in keys:
                p, t, m = z[f'{k}_p'], z[f'{k}_t'], z[f'{k}_m']
                if k == 'sw0':
                    p = p @ self.H[0].T + self.H[1]
                V.append(p)
                F.append(t + base)
                base += len(p)
                G.append(np.array([GREY.get(names[q], .035) for q in range(len(names))])[m])
        self.V, self.F, self.G = np.concatenate(V), np.concatenate(F), np.concatenate(G)
        self.tree = BVHTree.FromPolygons(self.V.tolist(), self.F.tolist())
        V, F, K, base = [], [], [], 0
        for k in ('glass0', 'dglass0'):
            p, t, m = o[f'{k}_p'], o[f'{k}_t'], o[f'{k}_m']
            on = np.isin(m[t[:, 0]], list(PANE))
            V.append(p)
            F.append(t[on] + base)
            K.append(m[t[on][:, 0]])
            base += len(p)
        self.K = np.concatenate(K)
        self.glass = BVHTree.FromPolygons(np.concatenate(V).tolist(), np.concatenate(F).tolist())
        self.i = i

    def group(self, key):
        i = self.i
        p, n = i[f'{key}_p'], i[f'{key}_n']
        if key.startswith('sw'):
            p, n = p @ self.H[0].T + self.H[1], n @ self.H[0].T
        return p, n


def dirs(n):
    i = np.arange(n) + .5
    r, t = np.sqrt(i / n), i * 2.39996
    return np.stack([r * np.cos(t), r * np.sin(t), np.sqrt(1 - i / n)], 1)


C = None


def cast(job):
    """For places with normals: share of light from six sides, share that is free close by, and for every ray that ended inside where it did."""
    P, N, rays, seed = job
    D = dirs(rays)
    rng = np.random.default_rng(seed)
    T, near = np.zeros((len(P), 6)), np.zeros(len(P))
    hits = np.full((len(P), rays), -1, np.int32)
    cast, pane, K = C.tree.ray_cast, C.glass.ray_cast, C.K
    for k in range(len(P)):
        n = N[k]
        a = (0, 0, 1.0) if abs(n[2]) < .9 else (1.0, 0, 0)
        x = np.cross(a, n)
        x /= np.linalg.norm(x)
        y = np.cross(n, x)
        w = rng.uniform(0, 6.283)
        c, s = np.cos(w), np.sin(w)
        d = D @ np.stack([c * x + s * y, -s * x + c * y, n])
        q = Vector(P[k] + n * .0025)
        free = 0
        for j, e in enumerate(d.tolist()):
            v = Vector(e)
            _, _, f, h = cast(q, v, 5.0)
            if f is not None:
                hits[k, j] = f
                free += min(h / .09, 1.0)
                continue
            free += 1
            g = pane(q, v, 5.0)[2]
            t = 1.0 if g is None else PANE[int(K[g])]
            for ax in range(3):
                T[k, ax * 2 + (e[ax] < 0)] += t * e[ax] * e[ax]
        near[k] = free / rays
    return T / rays, near, hits


def start(name):
    global C
    C = Cabin(name)


def pack(name):
    t0 = time.time()
    cab = Cabin(name)
    info = cab.info
    keys = sorted({k.rsplit('_', 1)[0] for k in cab.i.files})
    where, P, N, base = {}, [], [], 0
    for k in keys:
        p, n = cab.group(k)
        # Equal places are worked out once.
        q = np.round(np.concatenate([p * 700, n * 14], 1)).astype(np.int64)
        _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
        where[k] = base + inv.reshape(-1)
        P.append(p[first])
        N.append(n[first])
        base += len(first)
    P, N = np.concatenate(P), np.concatenate(N)
    print(' ', len(P), 'places', flush=True)
    rays = 80
    cut = np.array_split(np.arange(len(P)), 64)
    with Pool(4, start, (name,)) as pool:
        T, near, hits = [], [], []
        for a, b, c in pool.imap(cast, [(P[i], N[i], rays, 7 + k) for k, i in enumerate(cut)]):
            T.append(a)
            near.append(b)
            hits.append(c)
        # Light at the middle of every face, for what is thrown back.
        used = np.unique(np.concatenate([h[h >= 0] for h in hits]))
        V, F = cab.V, cab.F
        c = V[F[used]].mean(1)
        fn = np.cross(V[F[used][:, 1]] - V[F[used][:, 0]], V[F[used][:, 2]] - V[F[used][:, 0]])
        fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
        cc = np.array_split(np.arange(len(used)), 32)
        X, Y = [], []
        for a, b, h in pool.imap(cast, [(c[i], fn[i], 32, 900 + k) for k, i in enumerate(cc)]):
            X.append(a)
            Y.append(h)
    T, near, hits = np.concatenate(T), np.concatenate(near), np.concatenate(hits)
    X, Y = np.concatenate(X), np.concatenate(Y)
    grey = cab.G[F[:, 0]]
    full = np.zeros((len(F) + 1, 6))
    full[used] = X * grey[used][:, None]
    # Two times from lining to lining.
    for _ in range(2):
        full[used] = (X + full[Y].sum(1) / Y.shape[1]) * grey[used][:, None]
    L = T + full[hits].sum(1) / rays
    print('  light', round(time.time() - t0), 's, mean share on the dashboard', L[where['body0'][cab.i['body0_m'] == CM['pad']]].mean(0).round(3).tolist(), flush=True)
    out, parts = {}, {}
    for k in keys:
        i, w = cab.i, where[k]
        p, n = game(i[f'{k}_p']), game(i[f'{k}_n'])
        m, t, o = i[f'{k}_m'], i[f'{k}_t'], i[f'{k}_o']
        l = L[w]
        out[f'{k}_p'] = np.hstack([np.round(p / UNIT * 32767), np.round(np.clip(o, 0, 1) * 32767)[:, None]]).astype('<i2').ravel()
        out[f'{k}_n'] = np.hstack([np.round(np.clip(n, -1, 1) * 127), m[:, None]]).astype('i1').ravel()
        u = i[f'{k}_u']
        # Seams longer than four metres start again.
        out[f'{k}_u'] = np.round(np.clip(u / UV, -1, 1) * 32767).astype('<i2').ravel()
        # Sides in the axes of the game: right, left, up, down, back, front. Then the free space close by.
        q = np.stack([l[:, 0], l[:, 1], l[:, 4], l[:, 5], l[:, 3], l[:, 2], near[w] ** 2, np.zeros(len(w))], 1)
        out[f'{k}_l'] = np.round(np.sqrt(np.clip(q, 0, 1)) * 255).astype('u1').ravel()
        out[f'{k}_i'] = t.astype('<u2' if len(p) < 65536 else '<u4').ravel()
        c = (p.min(0) + p.max(0)) / 2
        parts[k] = dict(c=[round(float(v), 4) for v in c], r=round(float(np.linalg.norm(p - c, axis=1).max()), 4), tris=len(t))
        print(' ', k, len(p), parts[k]['tris'], flush=True)
    # What six sides of something held in front of the driver get, for the arms.
    global C
    C = cab
    at = np.array(info['hub']) + [0, -.08, .02]
    ax = np.array([(1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, -1, 0), (0, 1, 0)], float)
    q = np.concatenate([np.tile(at + np.array(s), (6, 1)) for s in ((-.17, 0, 0), (.17, 0, 0), (0, -.10, .06))])
    a, _, h = cast((q, np.tile(ax, (3, 1)), 600, 3))
    a = (a + full[h].sum(1) / 600).reshape(3, 6, 6).mean(0)
    to = lambda v: [round(float(x), 5) for x in game(np.array([v], float))[0]]
    axes = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)

    def mat(v):
        """Rows of a frame in the axes of the car to columns in the axes of the game."""
        f = np.array(v).reshape(3, 4)
        f = axes @ f
        return [round(float(x), 5) for x in np.vstack([f, [0, 0, 0, 1]]).T.ravel()]
    meta = dict(name=name, eye=to(info['eye']), hub=to(info['hub']), lean=info['lean'], rim=info['rim'], tube=info['tube'], cluster=mat(info['cluster']), display=mat(info['display']), gate=mat(info['gate']), mirror=mat(info['mirror']), pivot=to(info['pivot']),
                icons=info['icons'], mats=info['mats'], hold=[[round(float(x), 4) for x in r[[0, 1, 4, 5, 3, 2]]] for r in a], parts=parts)
    container(f'{DST}/{name}_in.bin', out, meta)
    print(name, 'inside packed', round(time.time() - t0), 's', os.path.getsize(f'{DST}/{name}_in.bin') // 1024, 'KB', flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:] or ['pickup']:
        pack(n)
