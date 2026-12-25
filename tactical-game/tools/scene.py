"""Part library in one form and the expansion of all placed parts. Shared by bake.py and pack.py.
The order of vertices produced by expand() is the order in which the client rebuilds the level."""
import math, os
import numpy as np
from geo import G, L, LAYERS, OUT, Atlas
from kit import PARTS
from foliage import PLANTS

KIND = {'L': 0, 'P': 1, 'F': 2}
CH, HALF = 31.25, 125.0
NCH = 8
# Lightmap pixels per metre of ground.
GROUND = 8.0

# Variants of a prop: mesh, tint of the whole texture, texture tile of its own.
ALIAS = {'sedan_a': ('sedan', (1.05, 1.0, .93)), 'sedan_b': ('sedan', (.62, .22, .16)), 'sedan_c': ('hatch', (.42, .55, .66)), 'van_a': ('van', None), 'van_b': ('van', None, 'van_y'), 'wreck_a': ('wreck', (1, 1, 1))}
NOSCAN = ('ac_box',)


def mesh_of(g):
    P, N, U, A, B2, B, T, _, I = g.merged()
    return dict(pos=P, nor=N, uv=U, lay=A, lay2=B2, blend=B, tint=T, idx=I.astype(np.uint32))


def prop_mesh(name, lod, tiles, tile=None):
    d = np.load(f'{OUT}/props/{name}_{lod}.npz')
    x, y, w, h = np.array([tiles[tile or str(t)] for t in d['tiles']], np.float32)[d['mat']].T
    u, v = d['uv'][:, 0], d['uv'][:, 1]
    A = tiles['_size']
    pad = .5
    # Scans whose uv leaves the unit square repeat; none of ours do on purpose, so clamp.
    u, v = np.clip(u, 0, 1), np.clip(v, 0, 1)
    uv = np.stack([(x + pad + u * (w - 2 * pad)) / A[0], 1 - (y + pad + (1 - v) * (h - 2 * pad)) / A[1]], 1)
    n = len(u)
    return dict(pos=d['pos'].astype(np.float32), nor=d['nor'].astype(np.float32), uv=uv.astype(np.float32), tint=np.ones((n, 3), np.float32), idx=d['idx'].reshape(-1, 3))


def tile_layout():
    """Packs all prop tiles into one atlas."""
    from PIL import Image
    names = set()
    for f in sorted(os.listdir(f'{OUT}/props')):
        names |= {str(t) for t in np.load(f'{OUT}/props/{f}')['tiles']}
    names |= {a[2] for a in ALIAS.values() if len(a) > 2}
    sz = {n: Image.open(f'{OUT}/tiles/{n}_c.png').size for n in names}
    W = 4096
    a = Atlas(W)
    out = {}
    for n in sorted(names, key=lambda n: (-sz[n][1], -sz[n][0], n)):
        out[n] = (*a.put(*sz[n]), *sz[n])
    H = int(math.ceil(a.h / 256) * 256)
    out['_size'] = (W, H)
    return out


def library(names, tiles):
    """name -> (near, far): each a list of (kind, mesh)."""
    lib = {}
    for n in names:
        if n in PLANTS:
            r = []
            for wood, leaf in PLANTS[n]:
                q = []
                if wood.parts:
                    q.append((0, mesh_of(wood)))
                if leaf.parts:
                    m = mesh_of(leaf)
                    q.append((2, m))
                r.append(q)
            lib[n] = tuple(r)
        elif n in PARTS:
            p = PARTS[n]
            lib[n] = ([(0, mesh_of(p.near))], [(0, mesh_of(p.far))] if p.far else [])
        else:
            src, _, *own = ALIAS.get(n, (n, None))
            lib[n] = ([(1, prop_mesh(src, 0, tiles, *own))], [(1, prop_mesh(src, 1, tiles, *own))])
    return lib


def matrix(i):
    """yaw, pitch and roll in degrees: yaw about y, then pitch about x, then roll about z."""
    _, x, y, z, yaw, pitch, roll, sx, sy, sz = i[:10]
    a, b, c = (math.radians(v) for v in (yaw, pitch, roll))
    ca, sa, cb, sb, cc, sc = math.cos(a), math.sin(a), math.cos(b), math.sin(b), math.cos(c), math.sin(c)
    Y = np.array([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]])
    X = np.array([[1, 0, 0], [0, cb, -sb], [0, sb, cb]])
    Z = np.array([[cc, -sc, 0], [sc, cc, 0], [0, 0, 1]])
    return Y @ X @ Z, np.array([sx, sy, sz]), np.array([x, y, z])


PAD = 2


def pack_regions(R, ground, density):
    """Places the lightmap regions in an atlas 4096 wide. Returns corner, pixels per metre and height."""
    dens = np.full(len(R), density, float) * R[:, 2]
    dens[ground] = GROUND
    wh = np.ceil(R[:, :2] * dens[:, None]).astype(int) + 1 + 2 * PAD
    a = Atlas(4096)
    xy = np.zeros((len(R), 2), int)
    for i in sorted(range(len(R)), key=lambda i: (-min(wh[i]), -max(wh[i]))):
        xy[i] = a.put(int(wh[i][0]), int(wh[i][1]))
    return xy, dens, int(np.ceil(a.h / 64) * 64)


LAT = math.radians(31.5)
KEYS = (7.5, 10.5, 13.5, 16.5)


def sun_dir(hour):
    """Direction to the sun around the equinox at 31.5 degrees north. Same formula as src/shared/sky.ts."""
    h = (hour - 12) * math.pi / 12
    y = math.cos(LAT) * math.cos(h)
    return np.array([-math.sin(h), y, math.sin(LAT) * math.cos(h)])


def lamps(inst, names):
    """Lamps that burn at night: wall lamps and the heads on the power poles. x, y, z, power."""
    out = []
    n = 0
    for i in inst:
        k = names[int(i[0])]
        if k not in ('lamp', 'pole'):
            continue
        n += 1
        if k == 'lamp' and n % 5 in (1, 3):
            continue
        R, s, t = matrix(i)
        out.append((*(R @ (np.array([0, .1, .5] if k == 'lamp' else [0, 6.05, 1.35]) * s) + t), 1.0 if k == 'lamp' else 2.6))
    return np.array(out, np.float32)


def chunk_of(x, z):
    cx = np.clip(np.floor((np.asarray(x) + HALF) / CH), 0, NCH - 1)
    cz = np.clip(np.floor((np.asarray(z) + HALF) / CH), 0, NCH - 1)
    return (cz * NCH + cx).astype(int)


def order(inst):
    """Instances sorted by chunk, stable."""
    return np.argsort(chunk_of(inst[:, 1], inst[:, 3]), kind='stable')


def expand(inst, names, lib, far):
    """World space vertices of all instances. Returns kind -> dict(pos, nor, uv, tint, idx, lay.., inst)."""
    out = {0: [], 1: [], 2: []}
    base = {0: 0, 1: 0, 2: 0}
    cnt = {0: 0, 1: 0, 2: 0}
    for k, i in enumerate(inst):
        n = names[int(i[0])]
        R, s, t = matrix(i)
        tint = i[10:13] * np.array(ALIAS[n][1] if n in ALIAS and ALIAS[n][1] else (1, 1, 1))
        for kind, m in lib[n][1 if far else 0]:
            p = (m['pos'] * s) @ R.T + t
            nn = (m['nor'] / s) @ R.T
            nn /= np.linalg.norm(nn, axis=1, keepdims=True) + 1e-9
            q = dict(pos=p, nor=nn, uv=m['uv'], tint=m['tint'] * tint, idx=m['idx'] + base[kind], inst=np.full(len(p), k))
            if kind == 0:
                q.update(lay=m['lay'], lay2=m['lay2'], blend=m['blend'])
            out[kind].append(q)
            base[kind] += len(p)
    return {k: {f: np.concatenate([q[f] for q in v]) for f in v[0]} for k, v in out.items() if v}


FACADE = ('win_', 'door_', 'big_door', 'ac_box', 'pipe', 'meter', 'lamp', 'awning')


def part_cubes(inst, names, lib, M):
    """Where the light of every placed part is sampled: a small grid of points in its bounding box.
    Returns first point and grid size of every instance, its bounds in its own axes, and the points."""
    ext = {}
    for n in names:
        p = np.concatenate([m['pos'] for _, m in lib[n][0]])
        ext[n] = (p.min(0), p.max(0))
    solid = np.array([[b['x0'], b['z0'], b['x1'], b['z1'], b['h']] for b in M['buildings'] if b['kind'] == 'block'])
    first, count, grid, pts = [], [], [], []
    k = 0
    for i in inst:
        n = names[int(i[0])]
        R, s, t = matrix(i)
        lo, hi = ext[n]
        lo, hi = lo * s, hi * s
        lo, hi = np.minimum(lo, hi), np.maximum(lo, hi)
        c = np.clip(np.ceil((hi - lo) / 1.5 - .15), 1, 4).astype(int)
        a, b = lo.copy(), hi.copy()
        if n.startswith(FACADE):
            a[2], b[2], c[2] = .12, .12, 1
            if n.startswith(('ac_box', 'awning', 'lamp')):
                a[2] = b[2] = max(.3, hi[2] * .8)
        elif n.startswith('breach_'):
            # In the opening that it fills. The ends of its box are inside the wall around it.
            a[:2], b[:2] = lo[:2] * .6 + hi[:2] * [0, .2], hi[:2] * .6 + hi[:2] * [0, .2]
        m = np.where(c == 1, (a + b) / 2, a)
        q = np.where(c == 1, (a + b) / 2, b)
        g = np.stack(np.meshgrid(*[np.linspace(m[j], q[j], c[j]) for j in range(3)], indexing='ij'), -1).reshape(-1, 3)
        w = g @ R.T + t
        up = R[1] @ np.array([0, 1, 0])
        w[:, 1] = np.where((w[:, 1] > -.3) & (w[:, 1] < .12), .12, w[:, 1])
        # Points inside a solid building move out through the nearest wall.
        for j, x in enumerate(w):
            h = solid[(solid[:, 0] < x[0]) & (solid[:, 2] > x[0]) & (solid[:, 1] < x[2]) & (solid[:, 3] > x[2]) & (solid[:, 4] > x[1])]
            for b_ in h:
                e = [x[0] - b_[0], b_[2] - x[0], x[2] - b_[1], b_[3] - x[2]]
                o = int(np.argmin(e))
                if e[o] < 1.2:
                    x[0 if o < 2 else 2] = b_[o] + (-.12, .12, 0, 0)[o] if o < 2 else (b_[1] - .12 if o == 2 else b_[3] + .12)
                    if o == 1:
                        x[0] = b_[2] + .12
                    if o == 0:
                        x[0] = b_[0] - .12
        first.append(k)
        count.append(c)
        grid.append((*m, *q))
        pts.append(w)
        k += len(w)
    return np.array(first, np.int32), np.array(count, np.uint8), np.array(grid, np.float32), np.concatenate(pts)
