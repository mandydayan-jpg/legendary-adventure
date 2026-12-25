"""Clothes of the standing fighters: a cloth simulation puts trousers and shirts of the body model into folds, on the same body that carries the skeleton of the game.
Everything stays in the rest position of body.py, so the result only needs weights. usage: python dress.py <garment> ... (all without a name) -> .cache/out/people/<garment>.npz"""
import os
import sys
import time
import numpy as np
import scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
import human as H
from body import IX, SKIN, Body

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = f'{HERE}/.cache/out/people'
os.makedirs(OUT, exist_ok=True)


def edges(f):
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]], f[:, [3, 0]]]), 1)
    return np.unique(e, axis=0, return_counts=True)


def parts(f, n):
    """Label of the connected piece for every vertex."""
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]]])
    return connected_components(sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), False)[1]


def split(v, f, uv, w=None, soft=True):
    """Four faces for one: the old vertices keep their numbers, then come the middles of the edges and of the faces. soft: Catmull-Clark."""
    n = len(v)
    E = np.stack([f, np.roll(f, -1, 1)], -1).reshape(-1, 2)
    s = np.sort(E, 1)
    u, inv, cnt = np.unique(s, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(-1, 4)
    fp = v[f].mean(1)
    mid = v[u].mean(1)
    ep = mid.copy()
    if soft:
        s2 = np.zeros((len(u), 3))
        np.add.at(s2, inv.ravel(), np.repeat(fp, 4, 0))
        inner = cnt == 2
        ep[inner] = (mid[inner] * 2 + s2[inner]) / 4
        F, k = np.zeros((n, 3)), np.zeros(n)
        np.add.at(F, f.ravel(), np.repeat(fp, 4, 0))
        np.add.at(k, f.ravel(), 1)
        R, m = np.zeros((n, 3)), np.zeros(n)
        for j in (0, 1):
            np.add.at(R, u[:, j], mid)
            np.add.at(m, u[:, j], 1)
        k, m = np.maximum(k, 1)[:, None], np.maximum(m, 1)[:, None]
        vp = (F / k + 2 * R / m + (k - 3) * v) / k
        rim = u[~inner]
        B, c = np.zeros((n, 3)), np.zeros(n)
        for j in (0, 1):
            np.add.at(B, rim[:, j], v[rim[:, 1 - j]])
            np.add.at(c, rim[:, j], 1)
        on = c > 0
        vp[on] = v[on] * .75 + B[on] / np.maximum(c[on], 1)[:, None] * .25
    else:
        vp = v
    V = np.concatenate([vp, ep, fp])
    e = n + inv
    c = (n + len(u) + np.arange(len(f)))[:, None]
    q = np.stack([np.stack([f[:, i], e[:, i], c[:, 0], e[:, (i - 1) % 4]], 1) for i in range(4)], 1).reshape(-1, 4)
    ue = (uv + np.roll(uv, -1, 1)) / 2
    uc = uv.mean(1, keepdims=True)
    UV = np.stack([np.stack([uv[:, i], ue[:, i], uc[:, 0], ue[:, (i - 1) % 4]], 1) for i in range(4)], 1).reshape(-1, 4, 2)
    if w is None:
        return V, q, UV
    return V, q, UV, np.concatenate([w, w[u].mean(1), w[f].mean(1)])


def wear(body, name):
    """Piece of clothing of the body model in the axes of the game with weights on its skeleton."""
    from rig import game
    c = H.fit(body.raw, name)
    w = (body.W[c['refs']] * c['w'][..., None]).sum(1)
    uv = c['uv'][c['fuv']] * [1, -1] + [0, 1]
    # Turned into the axes of the game the faces keep their direction, a turn mirrors nothing.
    return game(c['v']) + [0, body.drop, 0], c['faces'], uv, w / w.sum(1, keepdims=True), c['fuv']


def take(v, f, uv, w, keep):
    ids, inv = np.unique(f[keep], return_inverse=True)
    return v[ids], inv.reshape(-1, 4), uv[keep], w[ids]


def pieces(body, name):
    """Shirt without sleeves, sleeves and trousers of an outfit."""
    v, f, uv, w, fu = wear(body, name)
    lab = parts(fu, int(fu.max()) + 1)[fu[:, 0]]
    mid = v[f].mean(1)
    kind = np.zeros(len(f), int)
    for i in np.unique(lab):
        m = lab == i
        x, y = mid[m, 0], mid[m, 1]
        kind[m] = 2 if abs(np.median(x)) > .25 and y.min() > .95 else 1 if y.max() < 1.12 else 0
    return {k: take(v, f, uv, w, kind == i) for i, k in enumerate(('shirt', 'trousers', 'sleeves')) if (kind == i).any()}


def borders(v, f):
    """Open borders of a mesh as lists of vertices."""
    e, n = edges(f)
    b = e[n == 1]
    k, l = connected_components(sp.coo_matrix((np.ones(len(b)), (b[:, 0], b[:, 1])), shape=(len(v), len(v))), False)
    return [np.unique(b[l[b[:, 0]] == i]) for i in np.unique(l[b[:, 0]])]


def rings(f, start, n, count):
    e, _ = edges(f)
    d = np.full(n, count)
    d[start] = 0
    for k in range(1, count):
        hit = np.zeros(n, bool)
        on = d < k
        hit[e[on[e[:, 0]], 1]] = hit[e[on[e[:, 1]], 0]] = True
        d[hit & (d > k)] = k
    return d


# ---------------------------------------------------------------- cut and simulation
def leg_axis(body, side):
    """Middle line of a leg: hip, knee, ankle."""
    return [body.sided(n, side) for n in ('thigh', 'shin', 'foot')]


def girth(v, body, table, low=.985):
    """Moves cloth of the legs away from their middle line by a factor that depends on the height."""
    out = v.copy()
    for s in 'LR':
        a, b, c = leg_axis(body, s)
        m = (v[:, 0] < 0) if s == 'L' else (v[:, 0] >= 0)
        y = v[m, 1]
        x = np.where(y > b[1], np.interp(y, [b[1], a[1]], [b[0], a[0]]), np.interp(y, [c[1], b[1]], [c[0], b[0]]))
        z = np.where(y > b[1], np.interp(y, [b[1], a[1]], [b[2], a[2]]), np.interp(y, [c[1], b[1]], [c[2], b[2]]))
        k = np.interp(y, *table)
        out[m, 0] = x + (v[m, 0] - x) * k
        out[m, 2] = z + (v[m, 2] - z) * k
    return out


def sheet(name, v, f):
    import bpy
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


zup = lambda v: np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)
yup = lambda v: np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


def drape(cut, start, f, pin, solid, frames=60, target=None, reach=.6, stiff=(24, 7, 2.0), mass=.3, gravity=1.0, gap=.0025, itself=True, friction=9, shrink=0.0, wind=None):
    """Cloth with the lengths of cut that begins as start. pin: how firmly every vertex is held, target: where the held ones go during the first part of the time.
    solid: [(vertices, faces)] of what is in the way. All in game axes."""
    import bpy
    from bl import reset
    sc = reset()
    c = sheet('cloth', zup(start), f)
    c.shape_key_add(name='Basis')
    k = c.shape_key_add(name='cut')
    k.data.foreach_set('co', zup(cut).astype(np.float32).ravel())
    k.value = 0
    if target is not None:
        t = c.shape_key_add(name='target')
        t.data.foreach_set('co', zup(target).astype(np.float32).ravel())
        for fr, x in ((1, 0.0), (max(2, int(frames * reach)), 1.0)):
            t.value = x
            t.keyframe_insert('value', frame=fr)
    for i, (v, q) in enumerate(solid):
        b = sheet(f'body{i}', zup(v), q)
        b.modifiers.new('c', 'COLLISION')
        b.collision.thickness_outer = .002
        b.collision.thickness_inner = .02
        b.collision.cloth_friction = friction
    g = c.vertex_groups.new(name='pin')
    lv = np.round(pin, 2)
    for x in np.unique(lv):
        if x > .005:
            g.add([int(i) for i in np.nonzero(lv == x)[0]], float(x), 'REPLACE')
    m = c.modifiers.new('cloth', 'CLOTH')
    q = m.settings
    q.rest_shape_key = k
    q.quality = 7
    q.mass = mass
    q.tension_stiffness = q.compression_stiffness = stiff[0]
    q.shear_stiffness, q.bending_stiffness = stiff[1], stiff[2]
    q.tension_damping = q.compression_damping = 10
    q.shear_damping, q.bending_damping, q.air_damping = 7, .8, 2.0
    q.vertex_group_mass = 'pin'
    q.pin_stiffness = 8
    q.shrink_min = shrink
    q.effector_weights.gravity = gravity
    o = m.collision_settings
    o.collision_quality = 3
    o.distance_min = gap
    o.friction = friction
    o.use_self_collision = itself
    o.self_distance_min = .0018
    o.self_friction = 5
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    sc.frame_start, sc.frame_end = 1, frames
    t0 = time.time()
    for i in range(1, frames + 1):
        sc.frame_set(i)
    p = np.empty(len(cut) * 3, np.float32)
    c.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices.foreach_get('co', p)
    p = yup(p.reshape(-1, 3).astype(float))
    print('  cloth', len(cut), 'vertices', round(time.time() - t0, 1), 's, moved', round(float(np.median(np.linalg.norm(p - start, axis=1)) * 1000), 1), 'mm in the middle,', round(float(np.linalg.norm(p - start, axis=1).max() * 1000), 1), 'at most', flush=True)
    return p


def figure(body, grow=0.0, low=0.0):
    """Skin of the whole body as an obstacle. low: metres that the leg below the top of the boots is thicker."""
    from arms import vertex_normals
    v = body.P[:SKIN].copy()
    n = vertex_normals(v, body.faces)
    d = np.full(len(v), grow) + low * np.interp(v[:, 1], [.20, .27], [1, 0])
    return v + n * d[:, None], body.faces


class Hull:
    """Smooth surface about an axis. Its radius is known for every height and angle, so cloth can be kept outside of it and never finds an edge to get caught in."""

    def __init__(self, meshes, axis, y0, y1, ny=60, nt=120, smooth=(1.2, 1.5), room=.0012, close=5):
        from gear import Wrap
        W = self.W = Wrap(meshes, axis, y0, y1, ny, nt, smooth, room, close)
        self.R = np.concatenate([W.R, W.R[:, :1]], 1)
        i, j = np.meshgrid(np.arange(ny - 1), np.arange(nt), indexing='ij')
        k = (j + 1) % nt
        self.v, self.f = W.P.reshape(-1, 3), np.stack([i * nt + j, (i + 1) * nt + j, (i + 1) * nt + k, i * nt + k], -1).reshape(-1, 4)
        n = np.cross(self.v[self.f[:, 2]] - self.v[self.f[:, 0]], self.v[self.f[:, 3]] - self.v[self.f[:, 1]])
        c = np.repeat(W.c[:-1], nt, 0)
        if (n[:, [0, 2]] * (self.v[self.f].mean(1)[:, [0, 2]] - c)).sum() < 0:
            self.f = self.f[:, ::-1]

    def polar(self, v):
        """Middle of the hull at the height of every point, angle from the front (left positive) and distance."""
        W = self.W
        c = np.stack([np.interp(v[:, 1], W.y, W.c[:, 0]), np.interp(v[:, 1], W.y, W.c[:, 1])], 1)
        q = v[:, [0, 2]] - c
        return c, np.arctan2(-q[:, 0], -q[:, 1]), np.hypot(q[:, 0], q[:, 1])

    def radius(self, t, y):
        from scipy.ndimage import map_coordinates
        W = self.W
        n = len(W.t)
        return map_coordinates(self.R, [np.clip((y - W.y[0]) / (W.y[1] - W.y[0]), 0, len(W.y) - 1), ((t - W.t[0]) / (2 * np.pi) * n) % n], order=1, mode='nearest')

    def at(self, t, y, r):
        W = self.W
        return np.stack([np.interp(y, W.y, W.c[:, 0]) - np.sin(t) * r, y, np.interp(y, W.y, W.c[:, 1]) - np.cos(t) * r], 1)

    def outside(self, v, room):
        """Points between the ends of the hull at least room metres outside of it."""
        c, t, r = self.polar(v)
        on = (v[:, 1] > self.W.y[0]) & (v[:, 1] < self.W.y[-1])
        return np.where(on[:, None], self.at(t, v[:, 1], np.maximum(r, self.radius(t, v[:, 1]) + room)), v)


def shod(body, high):
    """Hull of the left foot in its boot or shoe with the calf above."""
    from boots import Last, collar, grid, upper
    _, U = upper(Last(body), .246 if high else .122, 44, 40)
    C = collar(U)
    leg = body.faces[(body.P[body.faces][:, :, 0] < 0).all(1) & (body.P[body.faces][:, :, 1] < .50).all(1)]
    a, k = body.sided('foot', 'L'), body.sided('shin', 'L')
    return Hull([(U.reshape(-1, 3), grid(U)[1]), (C.reshape(-1, 3), grid(C)[1]), (body.P[:SKIN], leg)], lambda y: tuple(np.interp(y, [a[1], k[1]], [a[i], k[i]]) for i in (0, 2)), .040, .40, 60, 96)


def hips(body, legs, y0=.84, y1=1.14):
    """Hull of the hips with the trousers on."""
    return Hull([legs, (body.P[:SKIN], body.faces)], lambda y: (0.0, -.010), y0, y1, 44, 140, (2.5, 3), .001, 11)


def lift(v, body, room, *more):
    """Cloth at least room metres outside of the skin and of other clothes."""
    import bpy  # noqa: F401, mathutils only exists after it
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    trees = [BVHTree.FromPolygons(q.tolist(), f.tolist()) for q, f in ((body.P[:SKIN], body.faces), *more)]
    v = v.copy()
    for _ in range(3):
        for t in trees:
            for i, p in enumerate(v.tolist()):
                q, n, _, d0 = t.find_nearest(Vector(p))
                d = (Vector(p) - q).dot(n)
                if d < room and d0 < .05:
                    v[i] = np.array(q + n * room)
    return v


def shirt(body, outfit, tucked, twice=False, wide=1.03, long=1.04):
    """Upper part without sleeves. The armholes stay where the sleeves of arms.py begin."""
    import bpy
    v, f, uv, w = pieces(body, outfit)['shirt']
    for _ in range(2 if twice else 1):
        v, f, uv, w = split(v, f, uv, w)
    n = len(v)
    b = borders(v, f)
    arm = [q for q in b if abs(v[q, 0].mean()) > .16 and v[q, 1].mean() > 1.3]
    low = min(b, key=lambda q: v[q, 1].mean())
    neck = [q for q in b if v[q, 1].mean() > 1.45 and abs(v[q, 0].mean()) < .05]
    start = lift(v, body, .006)
    c = np.array([0, 0, .01])
    cut = start.copy()
    k = np.interp(v[:, 1], [1.0, 1.1, 1.30, 1.42], [wide, wide, wide * .995, 1.0])
    cut[:, [0, 2]] = c[[0, 2]] + (start[:, [0, 2]] - c[[0, 2]]) * k[:, None]
    t = v[low, 1].mean()
    cut[:, 1] = np.where(v[:, 1] < 1.38, 1.38 + (v[:, 1] - 1.38) * long, v[:, 1])
    fa = rings(f, np.concatenate(arm), n, 10)
    fn = rings(f, np.concatenate(neck), n, 14) if neck else np.full(n, 14)
    fl = rings(f, low, n, 8)
    pin = np.maximum(np.interp(fa, [0, 2, 5, 9], [1, .9, .3, 0]), np.interp(fn, [0, 6, 13], [1, .8, 0]))
    # The collar keeps its shape.
    pin = np.maximum(pin, np.interp(v[:, 1], [1.47, 1.51], [0, 1]))
    if tucked:
        pin = np.maximum(pin, np.interp(fl, [0, 2, 5], [1, .8, 0]))
    p = drape(cut, start, f, np.clip(pin, 0, 1), [figure(body, .001)], 48, None, stiff=(24, 7, 2.4))
    return dict(v=p, rest=start, cut=cut, f=f, uv=uv, w=w, far=fa, near=fl)


def ladder(v, f, ring, count):
    """Rows of vertices from a border on: for every vertex of the border the one behind it, count times."""
    e, _ = edges(f)
    far = rings(f, ring, len(v), count + 1)
    nb = {}
    for a, b in e:
        nb.setdefault(int(a), []).append(int(b))
        nb.setdefault(int(b), []).append(int(a))
    L = [np.asarray(ring)]
    for k in range(1, count + 1):
        L.append(np.array([min((x for x in nb[int(i)] if far[x] == k), key=lambda x: np.linalg.norm(v[x] - v[int(i)]), default=int(i)) for i in L[-1]]))
    return L


def field_shirt(body, y0=1.078, y1=.898, rows=15, n=144):
    """The simulated shirt with a skirt below the belt: it hangs from the hips in a few folds, the edge is turned in."""
    z = dict(np.load(f'{OUT}/shirt.npz'))
    l = np.load(f'{OUT}/slacks.npz')
    H1 = hips(body, (l['v'], l['f']))
    t = np.arange(n) / n * 2 * np.pi - np.pi
    rng = np.random.default_rng(11)
    k = np.array([4, 6, 9, 13, 17])
    amp, ph = np.array([.35, .5, .6, .42, .25]), rng.uniform(0, 2 * np.pi, (5, 2))
    u = np.concatenate([np.linspace(0, 1, rows), [1.0, .93]])
    R = []
    for i, q in enumerate(u):
        y = y0 + (y1 - y0) * q + .004 * np.sin(3 * t + 1) * q
        fold = (amp[:, None] * np.cos(k[:, None] * t + ph[:, :1] + ph[:, 1:] * .5 * q)).sum(0) / 1.3
        r = H1.radius(t, np.minimum(y, 1.02)) * (1 - .0 * q)
        r = r + .006 + .011 * q + .0085 * q ** 1.3 * fold + (.004 * np.sin(np.pi * min(q * 3, 1)))
        # Below the belt the cloth is gathered.
        r += .0022 * np.sin(31 * t + 2 * np.sin(5 * t)) * np.exp(-(q / .22) ** 2)
        if i >= rows:
            r -= .0028
        R.append(H1.at(t, y, r))
    R = np.array(R)
    m, n0 = len(R), len(z['v'])
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n), indexing='ij')
    q = (j + 1) % n
    f = np.stack([i * n + j, i * n + q, (i + 1) * n + q, (i + 1) * n + j], -1).reshape(-1, 4)
    v = R.reshape(-1, 3)
    nn = np.cross(v[f[:, 2]] - v[f[:, 0]], v[f[:, 3]] - v[f[:, 1]])
    turn = (nn * (v[f].mean(1) - [0, 1, -.01]) * [1, 0, 1]).sum() < 0
    a = np.concatenate([[0], np.cumsum(np.linalg.norm(np.roll(R[5], -1, 0) - R[5], axis=1))])
    b = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=2).mean(1))])
    uv = np.stack([np.stack([a[j], b[i]], -1), np.stack([a[j + 1], b[i]], -1), np.stack([a[j + 1], b[i + 1]], -1), np.stack([a[j], b[i + 1]], -1)], 2).reshape(-1, 4, 2)
    if turn:
        f, uv = f[:, ::-1], uv[:, ::-1]
    w = np.zeros((len(v), z['w'].shape[1]))
    d = np.clip((body.head[0][1] + .02 - v[:, 1]) / .12, 0, 1) * .60 * np.clip(np.abs(v[:, 0]) / .07, 0, 1)
    up = np.clip((v[:, 1] - 1.03) / .06, 0, 1) * .45
    w[:, IX['spine1']] = up
    w[:, IX['pelvis']] = 1 - d - up
    for s, side in enumerate('LR'):
        w[:, IX[f'hip{side}']] = d * ((v[:, 0] < 0) == (side == 'L'))
    w = np.maximum(w, 0)
    # Both parts keep their own scale in the picture, the skirt lies below the shirt there.
    s = np.linalg.norm(z['uv'][:, 0] - z['uv'][:, 1], axis=1).mean() / np.linalg.norm(z['v'][z['f'][:, 0]] - z['v'][z['f'][:, 1]], axis=1).mean()
    uv = uv * s + [0, float(z['uv'][..., 1].max()) + .1]
    c = lambda k, x: np.concatenate([z[k], x])
    return dict(v=c('v', v), rest=c('rest', v), cut=c('cut', v), f=c('f', f + n0), uv=c('uv', uv), w=c('w', w / w.sum(1, keepdims=True)), far=c('far', np.full(len(v), 10)), near=c('near', np.minimum(np.repeat(m - 3 - np.arange(m), n).clip(0), 8)))


def hoodie(body, outfit='outfit_male_casualsuit02', wide=1.12, long=1.12, knit=6, frames=52):
    """Hoodie: its cloth falls over a knitted edge that lies on the hips."""
    v, f, uv, w = pieces(body, outfit)['shirt']
    for _ in range(2):
        v, f, uv, w = split(v, f, uv, w)
    z = np.load(f'{OUT}/slacks.npz')
    H1 = hips(body, (z['v'], z['f']))
    n = len(v)
    b = borders(v, f)
    arm = [q for q in b if abs(v[q, 0].mean()) > .16 and v[q, 1].mean() > 1.3]
    low = min(b, key=lambda q: v[q, 1].mean())
    neck = [q for q in b if v[q, 1].mean() > 1.45 and abs(v[q, 0].mean()) < .05]
    start = H1.outside(lift(v, body, .008), .008)
    c = np.array([0, 0, -.004])
    cut = start.copy()
    k = np.interp(v[:, 1], [.90, 1.1, 1.30, 1.42], [wide * 1.01, wide, wide * .995, 1.0])
    cut[:, [0, 2]] = c[[0, 2]] + (start[:, [0, 2]] - c[[0, 2]]) * k[:, None]
    cut[:, 1] = np.where(v[:, 1] < 1.38, 1.38 + (v[:, 1] - 1.38) * long, v[:, 1])
    fa = rings(f, np.concatenate(arm), n, 10)
    fn = rings(f, np.concatenate(neck), n, 14)
    fl = rings(f, low, n, 14)
    pin = np.maximum(np.interp(fa, [0, 2, 5, 9], [1, .9, .3, 0]), np.interp(fn, [0, 6, 13], [1, .8, 0]))
    pin = np.maximum(pin, np.interp(v[:, 1], [1.47, 1.51], [0, 1]))
    pin = np.maximum(pin, np.interp(fl, [0, knit, knit + 2], [1, 1, 0]))
    # The knitted edge: even rows on the hips.
    t0, y0 = H1.polar(v)[1], v[:, 1]
    band = fl <= knit
    base = float(v[low, 1].mean())
    y = base + .0092 * fl
    start[band] = H1.at(t0[band], y[band], H1.radius(t0[band], y[band]) + .0050 + .0012 * np.sin(np.pi * fl[band] / knit))
    body_ = figure(body, .001)
    keep = (body_[0][body_[1]][:, :, 1] > 1.10).all(1)
    p = drape(cut, start, f, np.clip(pin, 0, 1), [(body_[0], body_[1][keep]), (H1.v, H1.f)], frames, None, stiff=(20, 6, 4.0), gap=.0035)
    p[band] = start[band]
    return dict(v=p, rest=start, cut=cut, f=f, uv=uv, w=w, far=fa, near=np.minimum(fl, 8))


def trousers(body, loose=False):
    """Combat trousers. Bloused: an elastic band gathers them above the boots. loose: they fall onto the shoes."""
    v, f, uv, w = pieces(body, 'outfit_male_casualsuit01')['trousers']
    v, f, uv, w = split(v, f, uv, w)
    wide = ([0, .30, .52, .75, .90, 1.0], [1.26, 1.24, 1.22, 1.15, 1.05, 1.0] if not loose else [1.24, 1.20, 1.17, 1.12, 1.04, 1.0])
    S = shod(body, not loose)
    side = v[:, 0] < 0
    mir = lambda p, m: p * [1 if m else -1, 1, 1]
    n = len(v)
    y = v[:, 1]
    hem = [b for b in borders(v, f) if v[b, 1].mean() < .5]
    top = [b for b in borders(v, f) if v[b, 1].mean() > .5]
    far = rings(f, np.concatenate(hem), n, 9)
    y0 = float(y[np.concatenate(hem)].mean())
    knee = body.head[IX['shinL']][1]
    start = girth(v, body, wide)
    cut = start.copy()
    # Longer than the leg: what is too much falls into folds.
    cut[:, 1] = np.where(y < knee, knee + (y - knee) * (1.05 if loose else .98), knee + (y - knee) * 1.02)
    end = .072 if loose else .226
    pin = np.zeros(n)
    for m in (True, False):
        k = np.nonzero((side == m) & (y < .40))[0]
        q = mir(start[k], m)
        # The end of the leg comes up to its place, everything above it is pushed together.
        u = np.clip((q[:, 1] - y0) / (.40 - y0), 0, 1)
        h = end + u * (.40 - end)
        _, t, r = S.polar(q)
        # In front the cloth lies on the laces, behind it hangs lower.
        h += (.020 * np.clip(np.cos(t), 0, 1) if loose else 0) * (1 - u) ** 2
        need = S.radius(t, h) + (.0055 if loose else .0045 + .018 * np.sin(np.pi * np.clip(u * 1.35, 0, 1)))
        start[k] = mir(S.at(t, h, np.maximum(need, r * np.clip(u * 3, 0, 1) if not loose else r)), m)
    if not loose:
        pin = np.interp(far, [0, 1, 2, 3], [1, 1, .5, 0])
    near = rings(f, np.concatenate(top), n, 14)
    pin = np.maximum(pin, np.interp(near, [0, 6, 13], [1, .9, 0]))
    bv, bf = figure(body, .001)
    keep = (bv[bf][:, :, 1] > .36).all(1)
    p = drape(cut, start, f, np.clip(pin, 0, 1), [(bv, bf[keep]), (S.v, S.f), (S.v * [-1, 1, 1], S.f[:, ::-1])], 64, None, gap=.0032)
    if not loose:
        # Below the band the end is turned in and up.
        for b in hem:
            m = bool(v[b, 0].mean() < 0)
            L = ladder(v, f, b, 2)
            q = mir(p[L[2]], m)
            _, t, r = S.polar(q)
            p[L[1]] = mir(S.at(t, q[:, 1] - .001, np.minimum(S.radius(t, q[:, 1]) + .0030, r - .001)), m)
            p[L[0]] = mir(S.at(t, q[:, 1] + .012, S.radius(t, q[:, 1] + .012) + .0010), m)
    return dict(v=p, rest=start, cut=cut, f=f, uv=uv, w=w, far=np.minimum(far, 7), near=near)


GARMENTS = dict(trousers=lambda b: trousers(b), slacks=lambda b: trousers(b, True), shirt=lambda b: shirt(b, 'outfit_male_casualsuit01', True), tunic=field_shirt, hoodie=hoodie)


if __name__ == '__main__':
    b = Body()
    for n in sys.argv[1:] or GARMENTS:
        print(n)
        np.savez(f'{OUT}/{n}.npz', **GARMENTS[n](b))
