"""Light and packing of the vehicles: python packcars.py [name ...] -> public/assets/cars/<name>.bin
Every vertex gets the share of the surroundings that it sees. A map of the ground around the vehicle holds the same for its contact shadow."""
import json
import os
import sys
import time
import numpy as np
import bpy  # noqa: F401  brings mathutils
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from pack import container
from carkit import GLASS, M, MATS

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, DST = f'{HERE}/.cache/out/cars', f'{HERE}/../public/assets/cars'
UNIT, UV = 4.0, 4.0
os.makedirs(DST, exist_ok=True)


def wheel_at(q, side, y, steer=0.0):
    """Points of a wheel in its place. side 1: right."""
    a = np.radians(steer) + (0 if side > 0 else np.pi)
    c, s = np.cos(a), np.sin(a)
    R = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
    return R, np.array([side * q['x'], y, q['z']])


class Rays:
    def __init__(self, parts, footprint):
        V, F, o = [], [], 0
        for p, t in parts:
            V.append(p)
            F.append(t + o)
            o += len(p)
        V, F = np.concatenate(V), np.concatenate(F)
        # The ground in the shadow of the vehicle is dark, the rest of it counts as bright.
        x0, x1, y0, y1 = footprint
        q = np.array([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)])
        F = np.concatenate([F, np.array([[0, 1, 2], [0, 2, 3]]) + len(V)])
        self.tree = BVHTree.FromPolygons(np.concatenate([V, q]).tolist(), F.tolist())

    def open(self, P, N, rays, reach, seed=3, lift=.003):
        i = np.arange(rays) + .5
        r, t = np.sqrt(i / rays), i * 2.39996
        D = np.stack([r * np.cos(t), r * np.sin(t), np.sqrt(1 - i / rays)], 1)
        rng = np.random.default_rng(seed)
        out, close = np.empty(len(P)), np.zeros(len(P))
        cast = self.tree.ray_cast
        for k in range(len(P)):
            n = N[k]
            a = (0, 0, 1.0) if abs(n[2]) < .9 else (1.0, 0, 0)
            x = np.cross(a, n)
            x /= np.linalg.norm(x)
            y = np.cross(n, x)
            w = rng.uniform(0, 6.283)
            c, s = np.cos(w), np.sin(w)
            d = D @ np.stack([c * x + s * y, -s * x + c * y, n])
            q = Vector(P[k] + n * lift)
            hit, lid = 0.0, 0
            for e in d.tolist():
                h = cast(q, Vector(e), reach)[3]
                if h is not None:
                    hit += 1 - (h / reach) ** 2
                    lid += .006 < h * (e[0] * n[0] + e[1] * n[1] + e[2] * n[2]) < .035
            out[k], close[k] = 1 - hit / rays, lid / rays
        return out, close


def uncover(o, close, T, M_):
    """Corners of the sheet under a strip of trim are dark, but nobody sees them. They take the light of their neighbours, or it would run out from under the strip."""
    hid = (close > .5) & (M_ == M['paint'])
    if not hid.any():
        return o
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    e = e[hid[e[:, 0]]]
    o, known = o.copy(), ~hid
    for _ in range(12):
        k = e[known[e[:, 1]] & ~known[e[:, 0]]]
        if not len(k):
            break
        s, c = np.bincount(k[:, 0], o[k[:, 1]], len(o)), np.bincount(k[:, 0], minlength=len(o))
        new = c > 0
        o[new] = s[new] / c[new]
        known |= new
    return o


def unique(P, N):
    """The left half looks like the right one, so every place is worked out once."""
    k = np.round(np.concatenate([np.abs(P[:, :1]), P[:, 1:], np.abs(N[:, :1]) * .05, N[:, 1:] * .05], 1) * 400).astype(np.int64)
    _, first, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    return first, inv.reshape(-1)


def game(v):
    """Car axes to the axes of the game: x right, y up, z back."""
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)


def pack(name):
    t0 = time.time()
    a = np.load(f'{SRC}/{name}_raw.npz')
    meta = json.load(open(f'{SRC}/{name}.json'))
    get = lambda g, l: {k: a[f'{g}{l}_{k}'] for k in 'pnumot'}
    W = meta['wheel']
    body = get('body', 0)
    solid = body['t'][body['m'][body['t'][:, 0]] != M['gap']]
    parts = [(body['p'], solid)] + [(q['p'], q['t']) for q in (get(g, 0) for g in ('door', 'cabin', 'dcabin'))]
    wh = get('wheel', 1)
    for y in (W['front'], W['rear']):
        for s in (1, -1):
            R, o = wheel_at(W, s, y)
            parts.append((wh['p'] @ R.T + o, wh['t']))
    lo, hi = body['p'].min(0), body['p'].max(0)
    rays = Rays(parts, (lo[0] * .84, hi[0] * .84, lo[1] + .25, hi[1] - .25))
    alone = Rays([(get('wheel', 0)['p'], get('wheel', 0)['t'])], (0, 0, 0, 0))
    out, info = {}, {}
    for key in sorted({k.rsplit('_', 1)[0] for k in a.files}):
        g, l = key[:-1], int(key[-1])
        q = get(g, l)
        i, inv = unique(q['p'], q['n'])
        tr = alone if g == 'wheel' else rays
        o, close = (v[inv] for v in tr.open(q['p'][i], q['n'][i], (56, 40, 40)[l], .5 if g == 'wheel' else 2.4))
        o = np.minimum(o, np.where(q['o'] < .999, q['o'], 1))
        if g in ('body', 'door'):
            o = uncover(o, close, q['t'], q['m'])
        # Mirrors and glass balls of the lamps get their light through the clear cover, which the rays do not know.
        o = np.where(np.isin(q['m'], [M[k] for k in ('bulb', 'chrome', 'led', 'amber', 'redin')]) & (g in ('body', 'door')), .45 + .55 * o, o)
        p = game(q['p'])
        n = game(q['n'])
        out[f'{key}_p'] = np.hstack([np.round(p / UNIT * 32767), np.round(np.clip(o, 0, 1) * 32767)[:, None]]).astype('<i2').ravel()
        out[f'{key}_n'] = np.hstack([np.round(np.clip(n, -1, 1) * 127), q['m'][:, None]]).astype('i1').ravel()
        out[f'{key}_u'] = np.round(np.clip(q['u'] / UV, -1, 1) * 32767).astype('<i2').ravel()
        out[f'{key}_i'] = q['t'].astype('<u2' if len(p) < 65536 else '<u4').ravel()
        c = (p.min(0) + p.max(0)) / 2
        info[key] = dict(c=[round(float(v), 4) for v in c], r=round(float(np.linalg.norm(p - c, axis=1).max()), 4), tris=len(q['t']))
        print(' ', key, len(i), 'places', info[key]['tris'], 'triangles', round(time.time() - t0), 's', flush=True)
    # Ground around the vehicle, 5 cm apart, first row in front.
    e, step = 1.0, .05
    nx, ny = int(np.ceil((hi[0] - lo[0] + 2 * e) / step)), int(np.ceil((hi[1] - lo[1] + 2 * e) / step))
    cx, cy = 0.0, (lo[1] + hi[1]) / 2
    x = cx + (np.arange(nx) + .5 - nx / 2) * step
    y = cy - (np.arange(ny) + .5 - ny / 2) * step
    X, Y = np.meshgrid(x, y)
    P = np.stack([X.ravel(), Y.ravel(), np.full(X.size, .004)], 1)
    i, inv = unique(P, np.tile([0, 0, 1.0], (len(P), 1)))
    o = rays.open(P[i], np.tile([0, 0, 1.0], (len(i), 1)), 72, 3.0)[0][inv].reshape(ny, nx)
    edge = np.minimum.reduce([np.arange(nx) + .5, nx - np.arange(nx) - .5])[None] * step, np.minimum(np.arange(ny) + .5, ny - np.arange(ny) - .5)[:, None] * step
    fade = np.clip(np.minimum(edge[0], edge[1]) / .45, 0, 1)
    o = 1 - (1 - o) * fade * fade * (3 - 2 * fade)
    out['ground'] = np.round(o * 255).astype('u1').ravel()
    meta['ground'] = dict(w=nx, h=ny, size=[round(nx * step, 3), round(ny * step, 3)], at=[0, round(-cy, 4)])
    meta['parts'] = info
    # Boxes in the axes of the game: x0, x1, y0, y1, z0, z1.
    box = lambda b: [b[0], b[1], b[4], b[5], -b[3], -b[2]]
    meta['engine'] = box(meta['engine'])
    h = meta['door']['hinge']
    meta['door']['hinge'] = [h[0], -h[1]]
    meta['solids'] = [box(b) for b in meta['solids']]
    meta['vent'] = [meta['vent'][0], meta['vent'][2], -meta['vent'][1]]
    meta['wheel']['front'], meta['wheel']['rear'] = -meta['wheel']['front'], -meta['wheel']['rear']
    container(f'{DST}/{name}.bin', out, meta)
    print(name, 'packed', round(time.time() - t0), 's', flush=True)


if __name__ == '__main__':
    for n in sys.argv[1:] or [f[:-5] for f in sorted(os.listdir(SRC)) if f.endswith('.json')]:
        pack(n)
