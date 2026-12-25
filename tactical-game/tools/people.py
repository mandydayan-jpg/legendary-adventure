"""Fighters of the game: clothes, boots, equipment and heads as skinned meshes in three levels of detail, each set with one picture, on the skeleton of body.py.
Everything is in metres in the rest position, nothing carries a scale. The sleeves with the arms come from arms.py and fit into the ends of the shirts.
usage: python people.py blue|red|skin [picture width] -> .cache/out/people/<set>_{c,n,m}.png and <set>.pkl
       python people.py pack -> public/assets/people/"""
import json
import os
import pickle
import sys
import time
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree
import atlas
import equip as Q
import human as H
from arms import vertex_normals
from body import IX, NAMES, PARENT, SKIN, Body
from boots import Last, collar, grid, laces, sole, upper
from dress import OUT, borders, edges, rings
from faces import FACES, head
from texel import fbm, linear, noise, raster, slope, spread, srgb, step, tangent, tilt

HERE = os.path.dirname(os.path.abspath(__file__))
DST = f'{HERE}/../public/assets/people'
NB = len(NAMES)
MM = .001
# What the client multiplies with a colour of the outfit. 0 = the picture as it is.
SLOT = dict(NONE=0, LEGS=1, TORSO=2, VEST=3, HEAD=4, FEET=5, WEB=6)
# Cloth that gets its colour later is stored with this brightness.
BASE = .40
# Colours of the blue fighter, plain olive.
BLUE = {k: linear(c) for k, c in dict(fabric=0x62654a, pocket=0x62654a, cordura=0x575a41, webbing=0x4c4f39, canvas=0x575a41, leather=0x37302a).items()}
# Which pieces of a set hide what lies below them: bit of the mask that every vertex carries.
VESTS = ['VEST_IMPROVISED', 'CHEST_RIG', 'VEST_HEAVY', 'VEST_TACTICAL', 'CARRIER']
COVERS = ['BANDANA', 'BALACLAVA', 'HALF_MASK', 'SCARF', 'KEFFIYEH', 'HELMET']
B = Body()
LAST = Last(B)


def tris(f):
    return f if f.shape[1] == 3 else np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])


def facing(v, f, uv, out):
    """Turns the faces so that they look away from the points out (one per vertex)."""
    q = v[f]
    n = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    if ((q.mean(1) - out[f].mean(1)) * n).sum() < 0:
        return f[:, ::-1], uv[:, ::-1]
    return f, uv


# ---------------------------------------------------------------- shoulders
def sleeve():
    """Half width of the resting left sleeve about the upper arm, by the way along the bone and the angle."""
    from scipy.interpolate import LinearNDInterpolator
    from rig import IX as AX
    from rig import Arm
    l = pickle.load(open(f'{HERE}/.cache/out/arms_lods.pkl', 'rb'))[0]
    n, r, m = l['glove'], l['rings'], l['ring']
    a = Arm()
    up = np.array([0, B.drop, 0])
    q = l['p'][n:n + r * m] + up
    S, E = a.head[AX['upper']] + up, a.head[AX['fore']] + up
    ax = H.unit(E - S)
    u = H.unit(np.cross(ax, [0, 0, 1.0]))
    w = np.cross(u, ax)
    d = q - S
    x = d @ ax
    k = (x > -.03) & (x < .20)
    th = np.arctan2(d[k] @ w, d[k] @ u)
    P = np.concatenate([np.stack([x[k], (th + o) * .10], 1) for o in (-2 * np.pi, 0, 2 * np.pi)])
    return S, ax, u, w, LinearNDInterpolator(P, np.tile(np.hypot(d[k] @ u, d[k] @ w), 3))


def shoulders(v, f, uv, w, rows=6):
    """From the armhole on the shirt goes on over the sleeve of arms.py, a little beyond its end, and turns in there."""
    S, ax, a, b, width = sleeve()
    n = n0 = len(v)
    V, F, U, K = [v], [f], [uv], [w.copy()]
    holes = [o for o in borders(v, f) if abs(v[o, 0].mean()) > .16 and v[o, 1].mean() > 1.3]
    e, c = edges(f)
    rim = {tuple(x) for x in e[c == 1]}
    for ring in holes:
        side = 'L' if v[ring, 0].mean() < 0 else 'R'
        mir = (lambda p: p) if side == 'L' else (lambda p: p * [-1, 1, 1])
        up, cl = IX[f'upper{side}'], IX[f'clav{side}']
        on = np.zeros(n0, bool)
        on[ring] = True
        far = rings(f, ring, n0, 12)
        k = np.interp(far, [0, 2, 4, 6, 8, 11], [.66, .46, .28, .14, .05, 0])[:, None]
        K[0] = K[0] * (1 - k)
        K[0][:, up] += k[:, 0]
        cols, inner = [], {}
        for i in np.nonzero(on[f].any(1))[0]:
            p = f[i]
            for j in range(4):
                A, B1, C, D = (int(p[(j + o) % 4]) for o in range(4))
                if (min(A, B1), max(A, B1)) in rim and on[A] and on[B1]:
                    cols.append((A, B1, D, C, uv[i, j], uv[i, (j + 1) % 4], uv[i, (j + 3) % 4], uv[i, (j + 2) % 4]))
                    inner.setdefault(A, []).append(D)
                    inner.setdefault(B1, []).append(C)
        ids = np.array(sorted(inner))
        E = mir(v[ids])
        I = mir(np.array([v[inner[i]].mean(0) for i in ids]))
        g = E - S
        al, an = g @ ax, np.arctan2(g @ b, g @ a)
        to = np.maximum(al + .022, .026)
        out = np.cos(an)[:, None] * a + np.sin(an)[:, None] * b
        wd = width(np.stack([np.clip(to, -.02, .19), an * .10], 1))
        wd = np.where(np.isfinite(wd), wd, np.nanmean(wd)) + .0028
        G = S + ax * to[:, None] + out * wd[:, None]
        L = np.linalg.norm(G - E, axis=1, keepdims=True)
        T0, T1 = H.unit(E - I) * L * .9, ax * .9 * L
        s = np.linspace(0, 1, rows)[1:]
        h = [E * (2 * q ** 3 - 3 * q * q + 1) + T0 * (q ** 3 - 2 * q * q + q) + G * (3 * q * q - 2 * q ** 3) + T1 * (q ** 3 - q * q) for q in s]
        h.append(G + ax * .003 - out * .010)
        N = {int(i): j for j, i in enumerate(ids)}
        base = n
        for q, p in zip([*s, 1.0], h):
            V.append(mir(p))
            z = np.zeros((len(ids), NB))
            x = np.interp(q, [0, .5, 1], [.66, .92, 1])
            # What does not go along with the arm hangs on the collar bone.
            z[:, up], z[:, cl] = x, 1 - x
            K.append(z)
            n += len(ids)
        way = {}
        key = lambda i, x: (i, round(float(x[0]), 4), round(float(x[1]), 4))
        for A, B1, D, C, ua, ub, ud, uc in cols:
            for i, j, x, y in ((A, D, ua, ud), (B1, C, ub, uc)):
                way.setdefault(key(i, x), []).append((x - y) / max(np.linalg.norm(v[i] - v[j]), 1e-6))
        at = lambda i, l: int(i) if l == 0 else base + (l - 1) * len(ids) + N[int(i)]
        lv = [0, *s, s[-1] + .12]
        for A, B1, D, C, ua, ub, ud, uc in cols:
            da, db = np.mean(way[key(A, ua)], 0), np.mean(way[key(B1, ub)], 0)
            la, lb = L[N[A], 0], L[N[B1], 0]
            for l in range(rows):
                F.append(np.array([[at(B1, l), at(A, l), at(A, l + 1), at(B1, l + 1)]]))
                U.append(np.array([[ub + db * lb * lv[l], ua + da * la * lv[l], ua + da * la * lv[l + 1], ub + db * lb * lv[l + 1]]]))
    return np.concatenate(V), np.concatenate(F), np.concatenate(U), np.concatenate(K)


# ---------------------------------------------------------------- pieces of a set
def garment(name, slot, part, arms=False, dense=1.0, edge='far'):
    """A simulated garment. edge: rows from which border the painter needs."""
    z = np.load(f'{OUT}/{name}.npz')
    v, f, uv, w = z['v'], z['f'], z['uv'], z['w']
    n = len(v)
    e = np.minimum(z[edge], 20).astype(float)
    # Looking outwards like the skin below.
    k = B.P[:SKIN]
    skin = vertex_normals(k, B.faces)
    q = v[f]
    m = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
    if (m * skin[cKDTree(k).query(q.mean(1))[1]]).sum() < 0:
        f, uv = f[:, ::-1], uv[:, ::-1]
    if arms:
        v, f, uv, w = shoulders(v, f, uv, w)
    it = atlas.Item(name, v, f, uv, 'fabric', SLOT[slot], part, None, w, dense=dense, scale=True)
    it.edge = np.concatenate([e, np.full(len(v) - n, 20.0)])
    return it


def footwear(top, slot, part):
    """Both boots or shoes."""
    low, L, out = top < .2, LAST, []
    u, U = upper(L, top, 32 if low else 40, 36)
    S, _ = sole(L, (.022, .016) if low else (.030, .021), low, 64)
    foot = lambda P: np.stack([(P - L.heel) @ L.f, P[:, 1], (P - L.heel) @ L.o], 1)

    def add(P, name, kind, sl, run=None, dense=1.0, out_=None):
        v, f, _ = grid(P)
        n, m = P.shape[:2]
        # Measured on the surface: along the rings and from ring to ring, evened out so that nothing overlaps.
        a = np.linalg.norm(np.roll(P, -1, 1) - P, axis=2).mean(0)
        x = np.concatenate([[0], np.cumsum(a)])
        y = np.concatenate([[0], np.cumsum(np.maximum(np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1), 1e-4))])
        i, j = f[:, 0] // m, np.tile(np.arange(m), n - 1)
        uv = np.stack([np.stack([x[j], y[i]], -1), np.stack([x[j + 1], y[i]], -1), np.stack([x[j + 1], y[i + 1]], -1), np.stack([x[j], y[i + 1]], -1)], 1)
        f, uv = facing(v, f, uv, np.repeat(P.mean(1), m, 0) if out_ is None else out_)
        l = np.column_stack([foot(v), np.zeros(len(v)) if run is None else run])
        for s in (1, -1):
            it = atlas.Item(name, v * [s, 1, 1], f if s > 0 else f[:, ::-1], uv if s > 0 else uv[:, ::-1], kind, SLOT[sl], part, l, None, key=(name, top, len(out) if name == 'lace' and s > 0 else None) if name != 'lace' else ('lace', top, len(v)), dense=dense)
            it.side, it.foot, it.tall = 'L' if s > 0 else 'R', l[:, :3], not low
            out.append(it)
    add(U, 'boot', 'leather', slot, np.repeat(u, U.shape[1]))
    add(collar(U), 'collar', 'leather', slot, None, .7)
    add(S, 'sole', 'sole', 'NONE', None, .8)
    c = S[0].mean(0)
    R = np.array([S[0]] + [c + (S[0] - c) * k for k in (.7, .4, .05)])
    add(R, 'tread', 'sole', 'NONE', None, .45, np.tile(c + [0, .1, 0], (R.size // 3, 1)))
    for q in laces(L, top, 5 if low else 8):
        add(q, 'lace', 'lace', 'NONE', None, .5)
    return out


# Material -> slot of the red outfits.
TINT = dict(cordura='VEST', canvas='VEST', canvas2='WEB', webbing='WEB', cloth='HEAD', woven='HEAD', knit='HEAD')


def gear(pieces, part, red=False, panels=False):
    """Pieces of equip.py. panels: what lies on the front or the back panel moves with it."""
    out = []
    for p in pieces:
        d = dict(lining=.35, helmet=.5).get(p.kind, .8 if p.kind in ('rubber', 'plastic') else 1.0)
        it = atlas.Item(p.name, p.v, p.f, p.uv, p.kind, SLOT[TINT[p.kind]] if red and p.kind in TINT else 0, part, p.l, None, p.key, d)
        it.one = getattr(p, 'one', None)
        c = p.v.mean(0)
        if panels and it.one is None and p.name == 'panel':
            it.one = 'front' if c[2] < 0 else 'back'
        elif panels and it.one is not None and abs(c[0]) < .165 and 1.05 < c[1]:
            it.one = 'front' if c[2] < 0 else 'back'
        elif panels and p.name in ('handle', 'roll', 'roll_strap'):
            it.one = 'back'
        out.append(it)
    return out


# ---------------------------------------------------------------- weights
class Skin:
    """Weights for whatever lies on the clothes: those of the cloth below, evened out."""

    def __init__(self, items):
        self.v, self.w = np.concatenate([i.v for i in items]), np.concatenate([i.w for i in items])
        self.t = cKDTree(self.v)

    def near(self, p, k=24, r=.030):
        d, i = self.t.query(p, k)
        g = np.exp(-(d - d[:, :1]) ** 2 / r ** 2)
        w = (self.w[i] * g[..., None]).sum(1)
        return w / w.sum(1, keepdims=True)


# Pieces that follow the cloth instead of moving as one.
SOFT = {'belt', 'side', 'shoulder', 'shoulder_web', 'pad', 'rig', 'rig_band', 'vest_front', 'vest_back', 'vest_shoulder', 'cross', 'tie1.15', 'tie1.23', 'cable', 'knee_strap'}


def weigh(items, cloth):
    S = Skin(cloth)
    groups = {}
    for it in items:
        if it.w is not None:
            continue
        if hasattr(it, 'foot'):
            # The sole bends at the ball of the foot, the shaft at the ankle.
            s, y = it.foot[:, 0], it.foot[:, 1]
            w = np.zeros((len(it.v), NB))
            toe = step(.168, .222, s - (y - .02) * .35)
            shin = step(.085, .150, y) * step(.205, .150, s)
            w[:, IX[f'toe{it.side}']] = toe * (1 - shin)
            w[:, IX[f'shin{it.side}']] = shin
            w[:, IX[f'foot{it.side}']] = (1 - toe) * (1 - shin)
            it.w = w
        elif it.name in SOFT:
            it.w = S.near(it.v)
        else:
            groups.setdefault(it.one if it.one is not None else id(it), []).append((it, S.near(it.v)))
    for g in groups.values():
        m = np.concatenate([w for _, w in g]).mean(0)
        for it, _ in g:
            it.w = np.tile(m, (len(it.v), 1))
    for it in items:
        four(it)


def four(it):
    """Four bones are enough, tiny shares are left out."""
    w = np.where(it.w < .02, 0, it.w)
    o = np.sort(w, 1)[:, -4][:, None]
    w = np.where(w >= o, w, 0)
    it.w = w / w.sum(1, keepdims=True)


# ---------------------------------------------------------------- what hides what
def covered(it, pieces, bit, reach=.055, back=.030, margin=2):
    """Marks the vertices of an item that lie under these pieces, but for a rim."""
    V, F, n = [], [], 0
    for p in pieces:
        V.append(p.v)
        F.append(tris(p.f) + n)
        n += len(p.v)
    t = BVHTree.FromPolygons(np.concatenate(V).tolist(), np.concatenate(F).tolist())
    hid = np.zeros(len(it.v), bool)
    for i, (p, m) in enumerate(zip(it.v, it.n)):
        p, m = Vector(p), Vector(m)
        hid[i] = t.ray_cast(p, m, reach)[0] is not None or back > 0 and t.ray_cast(p, -m, back)[0] is not None
    e, _ = edges(it.f)
    for _ in range(margin):
        s = hid.copy()
        s[e[~hid[e[:, 0]], 1]] = False
        s[e[~hid[e[:, 1]], 0]] = False
        hid = s
    it.hide = getattr(it, 'hide', np.zeros(len(it.v), np.uint8)) | (hid * (1 << bit)).astype(np.uint8)
    return hid


# ---------------------------------------------------------------- levels of detail
def reduce(it, uv, faces):
    """Mesh with about that many triangles: vertices, triangles, places in the picture per corner."""
    me = bpy.data.meshes.new('d')
    me.from_pydata(it.v.tolist(), [], it.f.tolist())
    me.uv_layers.new(name='uv').uv.foreach_set('vector', uv.reshape(-1, 2).astype(np.float32).ravel())
    o = bpy.data.objects.new('d', me)
    bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1.0, faces / (len(it.f) * 2))
    m.use_collapse_triangulate = True
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    q = e.to_mesh()
    q.calc_loop_triangles()
    n = len(q.loop_triangles)
    t, lo = np.empty(n * 3, np.int32), np.empty(n * 3, np.int32)
    q.loop_triangles.foreach_get('vertices', t)
    q.loop_triangles.foreach_get('loops', lo)
    p = np.empty(len(q.vertices) * 3, np.float32)
    q.vertices.foreach_get('co', p)
    u = np.empty(len(q.loops) * 2, np.float32)
    q.uv_layers['uv'].uv.foreach_get('vector', u)
    e.to_mesh_clear()
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(me)
    p, t, u = p.reshape(-1, 3).astype(float), t.reshape(-1, 3), u.reshape(-1, 2)[lo].reshape(-1, 3, 2).astype(float)
    A, C, D = (p[t[:, k]] for k in range(3))
    ok = np.linalg.norm(np.cross(C - A, D - A), axis=1) > 1e-11
    return p, t[ok], u[ok]


def smooth(v, t):
    n = np.zeros_like(v)
    c = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    for k in range(3):
        np.add.at(n, t[:, k], c)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-15)


# Triangles in the three levels.
COUNT = {'trousers': (8600, 2800, 760), 'slacks': (7800, 2500, 680), 'shirt': (4200, 1500, 400), 'tunic': (6400, 2300, 560), 'hoodie': (4600, 1700, 460), 'net': (4600, 1400, 280), 'helmet': (700, 300, 0), 'lining': (420, 160, 0),
         'boot': (1700, 560, 150), 'sole': (560, 200, 60), 'tread': (128, 64, 24), 'collar': (216, 72, 0), 'lace': (36, 0, 0),
         'balaclava': (4200, 1400, 340), 'mask': (3000, 1000, 240), 'bandana': (2600, 900, 220), 'scarf': (2400, 800, 200), 'keff_top': (2400, 800, 200), 'pack': (900, 320, 90), 'panel': (760, 260, 70), 'side': (420, 150, 40),
         'cable': (300, 0, 0), 'antenna': (120, 40, 0), 'head': (5200, 1700, 420), 'eye': (180, 60, 0), 'hand': (2600, 800, 150)}


def budget(it, lod):
    n = len(it.f) * 2
    if it.name in COUNT:
        return min(n, COUNT[it.name][lod])
    if it.name.startswith(('keff_', 'scarf_', 'mask_')):
        return min(n, (900, 340, 100)[lod])
    small = float(np.ptp(it.v, 0).max())
    if lod == 2 and small < .055 or lod == 1 and small < .020:
        return 0
    return int(max(n * (.50, .18, .05)[lod], 24 if lod == 0 else 12))


def meshes(items, places):
    """Three levels of all items: vertices, normals, places, weights, slot, marks and the triangles of every part."""
    out = []
    for lod in range(3):
        K, T, at = {k: [] for k in ('p', 'n', 'u', 'w', 'ao', 'slot', 'hide')}, {}, 0
        for it, uv in zip(items, places):
            n = budget(it, lod)
            if n < 4:
                if lod == 0:
                    raise SystemExit(f'{it.name}: no triangles')
                continue
            p, t, u = reduce(it, uv, n)
            if not len(t):
                continue
            g = smooth(p, t)
            if lod == 0:
                it.low = p, g, t, u
            key = np.concatenate([t.reshape(-1, 1), np.round(u.reshape(-1, 2) * 65535)], 1).astype(np.int64)
            _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
            vi = t.reshape(-1)[first]
            _, near = cKDTree(it.v).query(p[vi], min(3, len(it.v)))
            w = it.w[near].mean(1)
            for k, x in dict(p=p[vi], n=g[vi], u=u.reshape(-1, 2)[first], w=w, ao=it.ao[near].mean(1), slot=np.full(len(vi), it.slot), hide=getattr(it, 'hide', np.zeros(len(it.v), np.uint8))[near[:, 0]]).items():
                K[k].append(x)
            T.setdefault(it.part, []).append(inv.reshape(-1, 3) + at)
            at += len(vi)
        d = {k: np.concatenate(v) for k, v in K.items()}
        d['parts'] = {k: np.concatenate(v) for k, v in T.items()}
        out.append(d)
        print('  level', lod, at, 'vertices,', {k: len(v) for k, v in d['parts'].items()}, flush=True)
    return out


def shade(items, others=(), reach=.16, rays=40, most=3000):
    """How much of the sky the surroundings leave free, per vertex."""
    V, F, n = [], [], 0
    for v, f in [(i.v, i.f) for i in items] + list(others):
        V.append(v)
        F.append(tris(f) + n)
        n += len(v)
    t = BVHTree.FromPolygons(np.concatenate(V).tolist(), np.concatenate(F).tolist())
    rng = np.random.default_rng(5)
    D = rng.normal(size=(rays, 3))
    D /= np.linalg.norm(D, axis=1, keepdims=True)
    for it in items:
        a = np.ones(len(it.v))
        pick = np.arange(len(it.v)) if len(it.v) <= most else np.sort(rng.choice(len(it.v), most, False))
        for i in pick:
            m = it.n[i]
            o = Vector(it.v[i] + m * .0025)
            s = 0.0
            for q in (D + m * 1.02).tolist():
                x = t.ray_cast(o, q, reach)[3]
                s += 1 if x is None else (x / reach) ** .8 * .9
            a[i] = s / rays
        if len(pick) < len(a):
            _, k = cKDTree(it.v[pick]).query(it.v, 4)
            a = a[pick][k].mean(1)
        it.ao = a


# ---------------------------------------------------------------- painting
line = lambda d, w=.55: np.exp(-(d / w) ** 2)


def stripes(l, pitch=38.0, wide=25.0):
    """Rows of webbing for pouches: height, stitching and where they are. Millimetres."""
    x, y, e = l[:, 0] * 1000, l[:, 1] * 1000, l[:, 2] * 1000
    q = np.abs((y + pitch * 100) % pitch - pitch / 2)
    m = step(wide / 2 + .7, wide / 2 - .7, q) * step(9, 11, e)
    k = line(np.abs((x + pitch * 100 + pitch / 2) % pitch - pitch / 2), 1.1) * m
    return m * 1.25 - k * .9, k, m


def leather(S, z, st, big, mid, fine):
    """Boot or shoe. l: along the foot, height, sideways, run along the last."""
    P, N, l = S['P'], S['N'], S['l']
    s, y, x = (l[:, :3] * 1000).T
    u, tall = l[:, 3], S['tall']
    z = z + mid * .35 + fbm(P, .0045, 3, 87) * .22
    # Creases where the foot bends and at the ankle.
    cr = np.clip(np.sin(s * .62 + 2.2 * noise(P, .016, 41) + y * .10) * step(178, 196, s) * step(238, 218, s) * step(30, 44, y), 0, 1)
    z -= cr * .85
    if tall:
        z -= np.clip(np.sin(y * .42 + 1.8 * noise(P, .02, 43)) * step(100, 118, y) * step(200, 165, y), 0, 1) * .75
    # Seams: cap of the toe, the part round the heel, the facings of the laces.
    cap, back = s - (236 - .0026 * x ** 2), (92 - (y - 60) * .35) - s
    for q, on in ((cap, step(20, 28, y)), (back, step(118, 96, y) * step(16, 24, y))):
        z += .55 * step(-.8, .8, q) * on
        k = (line(q - 3.4) + line(q - 6.4)) * on
        st = st + k
        z -= k * .30
    face = np.abs(x) - np.interp(y, [60, 90, 130, 246], [21, 25, 27, 27])
    front = step(.02, .06, u) * step(.63, .60, u) * (N @ LAST.f > .1)
    z += .7 * step(.7, -.7, face) * front
    k = line(face + 3.2) * front
    st = st + k
    z -= .3 * k
    # Textile panels at the shaft.
    tex = step(112, 124, y) * (face > 6) * step(228, 220, y) * tall
    c = np.full((len(P), 3), BASE) * (1 - .22 * tex)[:, None] * (1 + .12 * big + .06 * fine)[:, None]
    rub = np.clip(step(.1, .7, mid) * (step(225, 262, s) + step(40, 12, s) * step(70, 40, y)), 0, 1)
    c = c * (1 + .55 * rub)[:, None]
    d = .30 + .55 * step(-.2, .7, fbm(P, .05, 3, 91)) + .45 * step(70, 20, y) + .5 * cr
    return z, st, c, .56 + .16 * mid + .2 * tex, tex * .8, d


def surface(S):
    """Relief in millimetres, stitches, colour, roughness, share of cloth and dust. S: what is known about the points."""
    P, l, k, name = S['P'], S['l'], S['kind'], S['name']
    n = len(P)
    x, y, e, h0 = (l * 1000).T
    z, st = np.zeros(n), np.zeros(n)
    big, mid, fine = fbm(P, .09, 3, 71), fbm(P, .022, 3, 81), noise(P, .0022, 73)
    c, ro, cl, d = np.full((n, 3), BASE), np.full(n, .93), np.ones(n), .25 + .5 * fbm(P, .07, 4, 75)
    if k == 'fabric':
        z, st, wear, d = uniform(S)
        c = c * (1 + .10 * big + .06 * fine)[:, None] * (1 + wear)[:, None]
    elif k == 'pocket':
        # Sewn pocket of the trousers: hem of the flap, stitches all round.
        for a in (4.0, 7.5):
            s = line(e - a)
            st += s
            z -= s * .35
        z += mid * .5
        c = c * (1 + .10 * big + .06 * fine + .22 * line(e, 1.6))[:, None]
    elif k in ('cordura', 'canvas', 'canvas2'):
        # Bound edge, one or two rows of stitches, swellings between them.
        tape = step(-4.5, -3.0, e) * step(3.6, 2.6, e)
        z += tape * .55
        for a in ((5.6, 9.0) if k == 'cordura' else (5.2,)):
            s = line(e - a, .6)
            st += s * (.65 + .35 * np.sin((x + y) * 2.2))
            z -= s * .42
        z += (.35 * line(e - 7.2, 1.6) if k == 'cordura' else 0) + mid * (.35 if k == 'cordura' else .75) + fbm(P, .008, 2, 83) * .12
        if name in ('panel', 'side', 'pack', 'pack_pocket') and k == 'cordura':
            a, b, m = stripes(l)
            z += a
            st += b * .8
            c = c * (1 - .10 * m)[:, None]
        c = c * (1 + .10 * big + .07 * fine)[:, None] * np.where(tape > .5, .86, 1)[:, None]
        rub = np.clip(line(e + .5, 2.6) * (.55 + .8 * mid) + .25 * step(.35, .8, mid) * step(2, 6, h0), 0, 1)
        c = c * (1 + (.30 if k == 'cordura' else .42) * rub)[:, None]
        cl[:] = .85
    elif k == 'webbing':
        s = line(e - 3.2, .5)
        st += s * (.6 + .4 * np.sin(x * 2.6))
        z += .10 * np.sin(x * 2.9) + .28 * line(np.abs(e) - 1.6, .7) - s * .25
        c = c * (1 + .08 * big + .10 * fine + .06 * np.sin(x * 2.9))[:, None] * (1 + .30 * line(e, 1.2))[:, None]
        cl[:], ro[:] = .55, .86
    elif k in ('plastic', 'rubber'):
        q = np.clip(step(.35, .9, noise(P * [1, .25, 1], .0045, 91)) * step(3, 8, h0), 0, 1)
        c = np.tile(linear(0x23231f if k == 'plastic' else 0x1b1b1a), (n, 1)) * np.maximum(1 + .14 * big + .9 * line(e, .9) + .35 * q, .3)[:, None]
        z += .10 * mid
        if name == 'knee_cap':
            z += .9 * step(1.5, .3, np.abs(np.abs(y) - 22)) + .9 * step(1.5, .3, np.abs(y))
            c = np.tile(linear(0x3b3d2c), (n, 1)) * (1 + .12 * big + .5 * line(e, 1.4) + .45 * q)[:, None]
        if name == 'talk':
            z += .8 * step(8.5, 7.5, np.hypot(x, y - 8)) + .35 * step(.6, .2, np.abs((y + 14) % 3 - 1.5)) * step(9, 8, np.abs(x)) * step(-4, -6, y)
        ro = (.48 if k == 'plastic' else .80) + .18 * mid + .2 * np.clip(d, 0, 1)
        cl[:] = 0
    elif k in ('cloth', 'woven', 'knit'):
        s = line(e - 6.0, .6)
        st += s * (.6 + .4 * np.sin((x + y) * 2.0))
        z += -s * .35 + .5 * line(e, 1.8) + mid * .8 + fbm(P, .007, 2, 85) * .2
        c = c * (1 + .12 * big + .08 * fine + .16 * mid)[:, None]
        if k == 'woven':
            # Net of thread over plain cloth, a few lines along the hem.
            t = 26.0
            a, b = (x + y) / 1.4142, (x - y) / 1.4142
            f = lambda q: t / 2 - np.abs((q + t * 100) % t - t / 2)
            fa, fb = f(a + 1.3 * np.sin(b * .24)), f(b + 1.3 * np.sin(a * .24))
            net = np.maximum(np.maximum(line(fa, 1.5), line(fb, 1.5)), line(np.hypot(fa, fb), 3.0))
            hem = np.maximum(line(e - 14, 1.6), np.maximum(line(e - 20, 1.6), line(e - 34, 3.0)))
            q = np.clip(np.where(e < 40, hem, net) * (.85 + .3 * fine), 0, 1)
            c = c * (1 - .66 * q)[:, None]
            z += .18 * q
        if k == 'knit':
            z += .28 * np.sin(x * 1.55)
            c = c * (1 + .10 * np.sin(x * 1.55))[:, None]
    elif k == 'net':
        # Two layers of blotchy net cloth.
        q = [linear(a) for a in (0x5b5f3f, 0x6a5b3c, 0x8b7f58, 0x3f4430)]
        a, b = fbm(P, .055, 3, 21), fbm(P, .050, 3, 25)
        c = np.tile(q[0], (n, 1))
        for m, w in ((a > .12, q[1]), (b > .20, q[2]), (b < -.24, q[3])):
            c = np.where(m[:, None], w, c)
        hole = step(.35, .8, np.sin(x * 1.35) * np.sin(y * 1.35))
        c = c * (1 - .48 * hole)[:, None] * (1 + .12 * big + .08 * fine)[:, None]
        z += mid * 1.3 - .35 * hole
        cl[:] = .6
    elif k == 'helmet':
        c = np.tile(linear(0x4b4e36), (n, 1)) * (1 + .10 * big + .10 * fine)[:, None]
        z += .05 * noise(P, .0016, 31)
        ro[:], cl[:] = .85, 0
    elif k == 'lining':
        c = np.tile(linear(0x1f201c), (n, 1)) * (1 + .2 * mid)[:, None]
        z += mid * 1.5
        cl[:] = .4
    elif k == 'brass40':
        t = step(4.5, 5.5, y)
        c = linear(0x9a9a92) * (1 - t)[:, None] + linear(0x5a5c3c) * t[:, None]
        c = c * (1 - .55 * line(y - 5, 1.0))[:, None] * (1 + .10 * mid)[:, None]
        z += -.6 * line(y - 5, .9) - .4 * line(y - 24, .8)
        ro, d = .38 + .3 * t + .15 * mid, d * .5
        cl[:] = 0
    elif k == 'leather':
        z, st, c, ro, cl, d = leather(S, z, st, big, mid, fine)
    elif k == 'sole':
        c = np.tile(linear(0x2a2826), (n, 1)) * (1 + .14 * big)[:, None]
        z += .5 * line(y - 14, 1.2) + mid * .3
        ro[:], cl[:] = .9, 0
        d = .55 + .5 * mid + .3 * step(16, 4, y)
    elif k == 'lace':
        c = np.tile(linear(0x24221e), (n, 1)) * (1 + .15 * fine)[:, None]
        cl[:] = .4
    else:
        raise SystemExit(f'no paint for {k}')
    return z, st, c, ro, cl, np.clip(d, 0, 1)


def flap(u, v, a, b, top, on, deep=1.0):
    """Pocket with a flap: u, v = millimetres from its middle, a, b = half size, top = height of the flap. Height and stitches."""
    d = np.maximum(np.abs(u) - a, np.abs(v) - b)
    body = step(.8, -.8, d) * on
    e = np.maximum(np.abs(u) - a - 2.5, np.abs(v - (b - top / 2 + 2)) - top / 2)
    lid = step(.8, -.8, e) * on
    h, st = (body * .9 + lid * 1.3) * deep, np.zeros(len(u))
    for q, w in ((d, body), (e, lid)):
        k = line(q + 4.0) * w
        h -= k * .35
        st += k
    return h + lid * .5 * step(7.5, 5.5, np.hypot(np.abs(u) - a * .62, v - (b - top + 13))), st


def uniform(S):
    """Seams, pockets and wear of trousers and shirts, from places on the standing body."""
    P, N, name, edge = S['P'], S['N'], S['name'], S['edge']
    x, y, zz = P.T
    X, Y = x * 1000, y * 1000
    z = fbm(P, .016, 3, 61) * .30 + fbm(P, .006, 2, 65) * .08
    st, wear = np.zeros(len(P)), np.zeros(len(P))
    if name in ('trousers', 'slacks'):
        # Long seam on the outside of the legs, a patch over the knees.
        h, k, a = B.sided('thigh', 'L'), B.sided('shin', 'L'), B.sided('foot', 'L')
        mz = np.interp(y, [a[1], k[1], h[1]], [a[2], k[2], h[2]]) * 1000
        mx = np.interp(y, [a[1], k[1], h[1]], [-a[0], -k[0], -h[0]])
        out = (np.abs(x) > mx) & (np.abs(N[:, 0]) > .5)
        q = np.abs(zz * 1000 - mz + 6)
        z += out * (.5 * line(q, 3.2) - .45 * line(q - 3.8) - .35 * line(q))
        st += out * line(q - 3.8)
        ky = (y - k[1]) * 1000
        front = N[:, 2] < -.05
        q = np.maximum(np.abs(np.abs(x) - mx) * 1000 - 88, np.abs(ky - 12) - 112)
        on = step(.7, -.7, q) * front
        s = (line(q + 3.6) + line(q + 7.6)) * on
        z += on * .55 - s * .3
        st += s
        wear += .16 * front * step(95, 20, np.hypot(ky, (np.abs(x) - mx) * 1000)) + .08 * step(.90, .97, y) * (N[:, 2] > .3) * step(1.03, .99, y)
        if name == 'slacks':
            s = line(edge - 3.0, .3)
            st += s
            z += .5 * step(3.4, 2.6, edge) - s * .3
        return z, np.clip(st, 0, 1), wear, .18 + .5 * fbm(P, .07, 4, 75) + .75 * step(.62, .12, y) + .35 * front * step(120, 40, np.abs(ky))
    front = N[:, 2] < -.25
    if name in ('shirt', 'tunic'):
        for s in (-1, 1):
            a, b = flap(X * s - 92, Y - 1318, 60, 70, 54, front * 1.0)
            z += a
            st += b
            if name == 'tunic':
                a, b = flap(X * s - 112, Y - 965, 70, 50, 40, (N[:, 2] < -.1) * 1.0, 1.1)
                z += a
                st += b
        q = np.abs(X - 4)
        p = front & (q < 60)
        k = line(q - 13.5) * p
        z += 1.1 * step(17.8, 16.6, q) * p - k * .3
        st += k
        for by in np.arange(1.0 if name == 'shirt' else .93, 1.46, .088):
            r = np.hypot(X - 4, Y - by * 1000)
            z += p * (.9 * step(6.2, 5.2, r) - .5 * step(2.0, 1.2, r))
            wear -= p * .30 * step(6.2, 5.2, r)
        q = np.abs(Y - 1452 + np.abs(X) * .18)
        on = np.abs(X) < 200
        k = line(q - 3.6) * on
        z += .45 * line(q, 3.0) * on - k * .4
        st += k
    else:
        # Hoodie: one large pocket in front, ribbed edge.
        q = np.maximum(np.abs(X) - np.interp(Y, [985, 1060, 1150], [150, 150, 105]), np.abs(Y - 1065) - 82)
        on = step(.9, -.9, q) * front
        k = (line(q + 4.0) + line(q + 8.0)) * on
        z += on * 1.1 - k * .35
        st += k
        rib = step(6.6, 5.8, edge)
        a = np.arctan2(x, -zz)
        z += rib * .9 * np.sin(a * 150)
        wear += rib * .06 * np.sin(a * 150)
    return z, np.clip(st, 0, 1), wear, .15 + .5 * fbm(P, .07, 4, 75) + .25 * step(1.15, .92, y)


def paint(items, places, W, name, tone=None, H=None, look=surface):
    """Pictures of a set: colour, relief with roughness, and mask (dust, hollows, cloth)."""
    H = H or W
    full, img = np.zeros((H, W), bool), np.zeros((H, W))
    A = atlas.Sheet(W, H)
    done = []
    for it, uv in zip(items, places):
        if it.first is not it:
            continue
        r, c, s = A.add(it, uv, {k: getattr(it, k) for k in ('l', 'edge', *getattr(it, 'more', ())) if getattr(it, k, None) is not None}, it.low, getattr(it, 'corner', {}))
        s.setdefault('l', np.zeros((len(r), 4)))
        s.setdefault('edge', np.full(len(r), 20.0))
        s |= dict(name=it.name, kind=it.kind, slot=it.slot, tall=getattr(it, 'tall', False), item=it)
        z, st, col, ro, cl, d = look(s)
        full[r, c] = True
        img[r, c] = z * MM
        if it.kind in ('fabric', 'net'):
            # Hollows of the folds: where the surface lies below what is around it.
            k = cKDTree(it.v[::3])
            _, q = k.query(it.v, 48)
            f0 = np.clip(((it.v - it.v[::3][q].mean(1)) * it.n).sum(1) / MM / 3.0, -1, 1)
            s['fold'] = A.last(f0)
        done.append((r, c, s, st, col * (tone[it.kind] / BASE if tone and it.kind in tone else 1), ro, cl, d))
    du, dv = slope(img, full)
    m = full.astype(float)
    low = gaussian_filter(np.where(full, img, 0), W / 420) / np.maximum(gaussian_filter(m, W / 420), 1e-3)
    out = [np.zeros((H, W, 3), np.float32) for _ in range(3)]
    for r, c, s, st, col, ro, cl, d in done:
        n = tilt(s['N'], s['Tu'], s['Tv'], du[r, c], dv[r, c])
        xy = np.clip(tangent(n, s['G'], s['Tu'], s['Tv']), -.97, .97)
        cav = np.clip(s.get('fold', 0) * .8 + np.clip((img[r, c] - low[r, c]) / MM, -1, 1) * .45, -1, 1)
        if s['kind'] not in ('skin', 'eye'):
            col = col * (1 + .14 * cav)[:, None] * (1 - .14 * np.clip(st, 0, 1))[:, None]
        out[0][r, c] = col
        out[1][r, c] = np.column_stack([xy * .5 + .5, np.clip(ro, .05, 1)])
        out[2][r, c] = np.column_stack([np.clip(d, 0, 1), np.clip(.94 + .26 * np.clip(cav, -1.6, .3), .3, 1), cl])
    for k, im in zip('cnm', (srgb(spread(out[0], full)), spread(out[1], full), spread(out[2], full))):
        Image.fromarray((np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{name}_{k}.png')
    print('  painted', round(float(full.mean() * 100)), '% of the picture', flush=True)


# ---------------------------------------------------------------- sets
def neck():
    return (B.P[:SKIN], B.faces[(B.P[B.faces][:, :, 1] > 1.45).all(1)])


def blue():
    F = Q.Figure(B, 'shirt', 'trousers')
    b = 'BODY'
    cloth = [garment('trousers', 'NONE', b), garment('shirt', 'NONE', b, True)]
    vest = gear(Q.carrier(F) + Q.pack(F) + Q.radio(F, F.back - .185, 1.262) + Q.sides(F) + Q.admin(F), b, panels=True)
    items = cloth + footwear(.246, 'NONE', b) + vest + gear(Q.belt(F) + Q.knee(F) + Q.cargo(F), b)
    for n, f in (('FRONT_MAGS', Q.mags), ('FRONT_BELTS', Q.boxes), ('FRONT_40MM', Q.rounds40)):
        items += gear(f(F), n, panels=True)
    hel = gear(Q.helmet(F) + Q.chinstrap(B.P[:SKIN], B.faces), 'HELMET')
    for i in hel:
        i.w = np.zeros((len(i.v), NB))
        i.w[:, IX['head']] = 1
        if i.name == 'net':
            i.v = calm(i.v, i.f, 2)
            i.n = vertex_normals(i.v, i.f)
    weigh(items, cloth)
    hid = covered(cloth[1], [i for i in vest if i.name in ('panel', 'side', 'pack')], VESTS.index('CARRIER'))
    print('  hidden under the vest', int(hid.sum()), 'of', len(hid))
    return items + hel, [(items + hel, [neck()])]


def calm(v, f, times, k=.5):
    """Evens out the smallest ripples."""
    e, _ = edges(f)
    c = np.bincount(e.ravel(), minlength=len(v))[:, None]
    for _ in range(times):
        s = np.zeros_like(v)
        np.add.at(s, e[:, 0], v[e[:, 1]])
        np.add.at(s, e[:, 1], v[e[:, 0]])
        v = v + (s / c - v) * k
    return v


# Vest -> shirts that it is worn over.
OVER = dict(VEST_IMPROVISED=('shirt', 'hoodie'), CHEST_RIG=('shirt', 'hoodie'), VEST_HEAVY=('tunic',), VEST_TACTICAL=('shirt',))


def red():
    legs = [garment('slacks', 'LEGS', 'LEGS', edge='far')] + footwear(.122, 'FEET', 'LEGS')
    tops = {n: garment(n, 'TORSO', f'TOP_{n.upper()}', True, edge='near') for n in ('shirt', 'hoodie', 'tunic')}
    weigh(legs, legs[:1])
    items, groups = list(legs), [(legs, [(tops['shirt'].v, tops['shirt'].f)])]
    for n, t in tops.items():
        four(t)
        items.append(t)
        groups.append(([t], [(legs[0].v, legs[0].f), neck()]))
    F = {}
    for i, n in enumerate(VESTS[:4]):
        t = OVER[n][-1]
        F.setdefault(t, Q.Figure(B, t, 'slacks'))
        ps = Q.VESTS[n](F[t]) + (Q.belt(F[t], 1.062, .046) if n == 'VEST_HEAVY' else [])
        g = gear(ps, n, True, n in ('VEST_HEAVY', 'VEST_TACTICAL'))
        weigh(g, [legs[0], tops[t]])
        for o in OVER[n]:
            hid = covered(tops[o], [p for p in g if p.name in ('panel', 'side', 'pack', 'rig', 'vest_front', 'vest_back', 'ak', 'belt')], i)
            print('  hidden under', n, o, int(hid.sum()), 'of', len(hid))
        items += g
        groups.append((g, [(legs[0].v, legs[0].f), (tops[t].v, tops[t].f)]))
    heads = [head(B, s) for s in FACES.values()]
    fh = B.faces[(B.P[B.faces][:, :, 1] > 1.42).all(1) & (np.abs(B.P[B.faces][:, :, 0]) < .17).all(1)]
    K = Q.Skull(heads, fh)
    S = Skin([type('o', (), dict(v=B.P[:SKIN][B.P[:SKIN, 1] > 1.42], w=B.W[:SKIN][B.P[:SKIN, 1] > 1.42]))])
    for n in COVERS[:5]:
        g = gear(Q.COVERS[n](K), n, True)
        for it in g:
            it.w = S.near(it.v, 24, .03)
            four(it)
        items += g
        groups.append((g, [(heads[0], fh)]))
    return items, groups


def build(name, W):
    t = time.time()
    items, groups = dict(blue=blue, red=red)[name]()
    print('  assembled', len(items), 'pieces', round(time.time() - t, 1), 's', flush=True)
    atlas.lay(items, W, W)
    places = [atlas.place(i, i.uv, i.lab, W, W) for i in items]
    for g, o in groups:
        shade(g, o)
    print('  shaded', round(time.time() - t, 1), 's', flush=True)
    lods = meshes(items, places)
    print('  reduced', round(time.time() - t, 1), 's', flush=True)
    paint(items, places, W, name, BLUE if name == 'blue' else None)
    pickle.dump(lods, open(f'{OUT}/{name}.pkl', 'wb'))
    print(name, round(time.time() - t, 1), 's')


# ---------------------------------------------------------------- files for the game
def layout(lods):
    """Arrays of all levels, and what is where. Bones, shares of the bones, hollows, slot and marks are whole numbers."""
    from arms import top4
    out, meta = {}, []
    for i, l in enumerate(lods):
        p = l['p']
        lo, hi = p.min(0), p.max(0)
        c, s = (lo + hi) / 2, float((hi - lo).max() / 2)
        j, w = top4(l['w'])
        n = l['n'] / np.maximum(np.linalg.norm(l['n'], axis=1, keepdims=True), 1e-9)
        parts, T, at = {}, [], 0
        for k, t in l['parts'].items():
            parts[k] = [at, len(t) * 3]
            T.append(t)
            at += len(t) * 3
        out |= {f'{i}_p': np.hstack([np.round((p - c) / s * 32767), np.zeros((len(p), 1))]).astype('<i2').ravel(), f'{i}_n': np.hstack([np.round(n * 127), l['slot'][:, None]]).astype('i1').ravel(),
                f'{i}_u': np.round(np.clip(l['u'], 0, 1) * 65535).astype('<u2').ravel(), f'{i}_j': j.ravel(), f'{i}_w': w.ravel(), f'{i}_i': np.concatenate(T).astype('<u2').ravel(),
                f'{i}_o': np.round(np.clip(l['ao'], 0, 1) * 255).astype('u1'), f'{i}_h': l['hide'].astype('u1')}
        meta.append(dict(c=[round(float(x), 6) for x in c], s=round(s, 6), verts=len(p), parts=parts))
    return out, dict(lods=meta)


def pack():
    from concurrent.futures import ThreadPoolExecutor
    from pack import avif, container
    os.makedirs(DST, exist_ok=True)
    for name in ('blue', 'red', 'skin'):
        d = pickle.load(open(f'{OUT}/{name}.pkl', 'rb'))
        if name == 'skin':
            a, m = layout(d['heads'])
            b, k = layout(d['hands'])
            container(f'{DST}/heads.bin', a, m)
            container(f'{DST}/hands.bin', b, k)
        else:
            container(f'{DST}/{name}.bin', *layout(d))

    def job(q):
        name, k, quality, sfx = q
        im = Image.open(f'{OUT}/{name}_{k}.png').convert('RGB')
        w = im.size[0] // (2 if k == 'm' else 1) // (2 if sfx else 1)
        t = im if im.size[0] == w else im.resize((w, w), Image.BOX)
        b = avif(t, quality, '4:4:4' if k != 'c' else '4:2:0')
        open(f'{DST}/{name}_{k}{sfx}.avif', 'wb').write(b)
        return f'{name}_{k}{sfx}', len(b) // 1024
    with ThreadPoolExecutor(3) as ex:
        print(dict(ex.map(job, [(n, k, q, s) for n in ('blue', 'red', 'skin') for k, q in (('c', 66), ('n', 68), ('m', 58)) for s in ('', '_s')])))


if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    pack() if sys.argv[1] == 'pack' else build(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2048)
