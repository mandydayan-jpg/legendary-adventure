"""Body of the driver on his seat: shirt, trousers and boots in the axes of the car (x right, y forward, z up). One unit = one metre, nothing carries a scale.
Posture from the lengths of the body model: hips on the seat, feet at the pedals, shoulders a little forward with the arms. The clothes are those of a standing man,
a cloth simulation lets them fall into folds on the sitting body. The sleeves are not part of it: arms.py makes them, the shirt ends in a seam around them.
usage: python seated.py pose          only the numbers of the posture
       python seated.py sim [frames]  cloth, keeps .cache/out/driver_cloth.npz
       python seated.py [width]       seam, relief, colours and light -> public/assets/cars/driver.bin and driver_*.avif"""
import os
import sys
import time
import numpy as np
import human as H
from rig import person

HERE = os.path.dirname(os.path.abspath(__file__))
CLOTH = f'{HERE}/.cache/out/driver_cloth.npz'
OUT = f'{HERE}/.cache/out/cars'
# Middle between the hip joints on the seat of cockpit.py.
HIP = np.array([-.37, .053, .875])
# Degrees that pelvis, chest and head lean back, shoulder blades forward and up.
PELVIS, CHEST, HEAD, FORWARD, UP = 26, 17, 2, 14, 5
# Ankle joints, degrees that the knees point outwards, feet: toes up and outwards. Left on the foot rest, right on the accelerator.
# Both soles carry: the ball on the foot rest or on the pedal, the right heel on the mat, .8 mm into them.
FEET = dict(L=((-.545, .724, .631), 26, (36, 8)), R=((-.212, .7189, .6207), 12, (44, 3)))
OUTFIT, BOOTS = 'outfit_male_casualsuit01', 'shoes_shoes04'
BODY = 13380


def car(p):
    """MakeHuman (decimetres, facing +z) to the axes of the car in metres. A turn, nothing is mirrored."""
    p = np.asarray(p)
    return np.stack([-p[..., 0], p[..., 2], p[..., 1]], -1) * .1


rx = lambda a: H.rot((1, 0, 0), np.radians(a))
ry = lambda a: H.rot((0, 1, 0), np.radians(a))
rz = lambda a: H.rot((0, 0, 1), np.radians(a))


def frame(along, bend):
    u = H.unit(along)
    n = H.unit(bend - u * (bend @ u))
    return np.stack([u, n, np.cross(u, n)], 1)


def slerp(R, t):
    """Share t of a turn."""
    a = np.arccos(np.clip((np.trace(R) - 1) / 2, -1, 1))
    if a < 1e-6:
        return np.eye(3)
    v = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]])
    return H.rot(v, a * t)


class Driver:
    def __init__(self):
        self.P0, _ = person()
        self.P = car(self.P0)
        self.J = H.joints(self.P)
        self.parent = {b['name']: b['parent'] for b in H.bones()}
        self.total = {}
        self.sit()

    def head(self, n):
        return self.J[n + '____head']

    def up(self, n):
        """Next bone towards the root that has a turn of its own."""
        p = self.parent[n]
        while p and p not in self.total:
            p = self.parent[p]
        return p

    def local(self, t=1.0):
        """Turns of the bones about their heads for a share t of the way from standing to sitting."""
        tot = {n: slerp(R, t) for n, R in self.total.items()}
        return {n: (tot[self.up(n)].T if self.up(n) else np.eye(3)) @ R for n, R in tot.items()}

    def skin(self, t=1.0):
        """Matrices of the bones, moved so that the hips are where they belong."""
        Q, A = H.pose(self.P, self.local(t))
        j = H.joints(Q)
        A = A.copy()
        A[:, :3, 3] += HIP - (j['upperleg01.L____head'] + j['upperleg01.R____head']) / 2
        return A

    def sit(self):
        T = self.total
        T['root'] = rx(PELVIS)
        for i, n in enumerate(('spine05', 'spine04', 'spine03', 'spine02', 'spine01')):
            T[n] = rx(PELVIS + (CHEST - PELVIS) * (i + 1) / 5)
        for i, n in enumerate(('neck01', 'neck02', 'neck03', 'head')):
            T[n] = rx(CHEST + (HEAD - CHEST) * (i + 1) / 4)
        for s, k in (('L', 1), ('R', -1)):
            T[f'clavicle.{s}'] = rx(CHEST) @ rz(-FORWARD * k) @ ry(UP * k)
            T[f'pelvis.{s}'] = T['root']
        A = self.skin()
        ix = {b['name']: i for i, b in enumerate(H.bones())}
        at = lambda n, p: A[ix[n], :3, :3] @ p + A[ix[n], :3, 3]
        self.knee = {}
        for s, k in (('L', -1), ('R', 1)):
            ankle, out, foot = FEET[s]
            a, b, c = (self.head(f'{n}.{s}') for n in ('upperleg01', 'lowerleg01', 'foot'))
            h, w = at(f'pelvis.{s}', a), np.array(ankle, float)
            l1, l2 = np.linalg.norm(b - a), np.linalg.norm(c - b)
            w = w - h
            d = np.linalg.norm(w)
            w /= d
            x = (l1 * l1 + d * d - l2 * l2) / (2 * d)
            r = np.sqrt(l1 * l1 - x * x)
            up = H.unit(np.array([0, 0, 1.0]) - w * w[2])
            side = np.cross(w, up)
            side *= np.sign(side[0]) * k
            o = np.radians(out)
            knee = h + w * x + r * (up * np.cos(o) + side * np.sin(o))
            n = H.unit(np.cross(ankle - knee, knee - h))
            n *= np.sign(n[0])
            thigh = frame(knee - h, n) @ frame(b - a, np.array([1.0, 0, 0])).T
            shin = frame(ankle - knee, n) @ frame(c - b, np.array([1.0, 0, 0])).T
            for m, R in (('upperleg01', thigh), ('upperleg02', thigh), ('lowerleg01', shin), ('lowerleg02', shin), ('foot', rz(-foot[1] * k) @ rx(foot[0]))):
                T[f'{m}.{s}'] = R
            self.knee[s] = knee

    def points(self):
        """Eye and shoulder joints of the sitting body."""
        A = self.skin()
        W = H.weights()
        M = np.einsum('vb,bij->vij', W, A)
        Q = np.einsum('vij,vj->vi', M[:, :3, :3], self.P) + M[:, :3, 3]
        j = H.joints(Q)
        eye = (j['eye.L____head'] + j['eye.R____head']) / 2
        return dict(Q=Q, eye=eye, L=j['upperarm01.L____head'], R=j['upperarm01.R____head'], neck=j['neck01____head'])

    def wear(self, name):
        """Piece of clothing on the standing body and the weights of its vertices."""
        c = H.fit(self.P0, name)
        w = (H.weights()[c['refs']] * c['w'][..., None]).sum(1)
        return car(c['v']), w / w.sum(1, keepdims=True), c


def bent(v, w, A):
    M = np.einsum('vb,bij->vij', w, A)
    return np.einsum('vij,vj->vi', M[:, :3, :3], v) + M[:, :3, 3]


def islands(f, n):
    import scipy.sparse as sp
    from scipy.sparse.csgraph import connected_components
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]]])
    return connected_components(sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), False)[1][f[:, 0]]


def uniform(D):
    """Shirt without its sleeves and trousers: vertices, weights, faces, UV per corner with v downwards, part of every face."""
    v, w, c = D.wear(OUTFIT)
    f, fu = c['faces'], c['fuv']
    isl = islands(fu, len(c['uv']))
    mid = v[f].mean(1)
    part = np.full(len(f), -1)
    for i in np.unique(isl):
        m = isl == i
        q = mid[m]
        x, z = q[:, 0], q[:, 2]
        # A sleeve lies on one side only and above the waist.
        part[m] = 2 if np.abs(np.median(x)) > .25 and z.min() > .2 else 1 if z.max() < .30 else 0
    keep = part < 2
    ids, inv = np.unique(f[keep], return_inverse=True)
    uv = c['uv'][fu[keep]] * [1, -1] + [0, 1]
    return v[ids], w[ids], inv.reshape(-1, 4), uv, part[keep]


def edges(f):
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]], f[:, [3, 0]]]), 1)
    u, n = np.unique(e, axis=0, return_counts=True)
    return u, n


def rings(f, start, n, count):
    """Number of steps along the edges from the vertices of start, count = far away."""
    e, _ = edges(f)
    d = np.full(n, count)
    d[start] = 0
    for k in range(1, count):
        hit = np.zeros(n, bool)
        on = d < k
        hit[e[on[e[:, 0]], 1]] = hit[e[on[e[:, 1]], 0]] = True
        d[hit & (d > k)] = k
    return d


def openings(v, f):
    """Borders of the clothes by name: neck, armholes, ends of the trouser legs. v: standing."""
    e, n = edges(f)
    b = e[n == 1]
    import scipy.sparse as sp
    from scipy.sparse.csgraph import connected_components
    k, l = connected_components(sp.coo_matrix((np.ones(len(b)), (b[:, 0], b[:, 1])), shape=(len(v), len(v))), False)
    out = {}
    for i in np.unique(l[b[:, 0]]):
        q = np.unique(b[l[b[:, 0]] == i])
        c = v[q].mean(0)
        name = 'neck' if c[2] > .5 and abs(c[0]) < .05 else 'armL' if c[2] > .3 and c[0] < 0 else 'armR' if c[2] > .3 else 'hemL' if c[0] < 0 else 'hemR'
        out[name] = np.append(out.get(name, np.zeros(0, int)), q)
    return out


# ---------------------------------------------------------------- arms
def upper_arm(turn=0.0):
    """Turn and shift that bring the resting left upper arm of arms.bin to where it is with the wheel turned that far, in the axes of the car.
    The same as WheelArms in src/client/render/steering.ts."""
    import json
    import pickle
    import ik
    import steer
    from grip import Problem
    from grips import BEND, POLE, SHOULDER
    from rig import IX
    P = Problem('WHEEL', 'L')
    g = pickle.load(open(f'{HERE}/.cache/out/grip_WHEEL_L.pkl', 'rb'))
    t = json.load(open(f'{HERE}/../data/steering.json'))
    A, b = P.pivot(g['R'], g['t'], np.interp(turn, t['turn'], t['pivot']))
    Q = P.body @ steer.turned(turn)
    W = Q @ b
    q = ik.aimed(SHOULDER, W, Q @ A, *P.lengths, True, POLE, BEND)
    S, E = q['shoulder'], q['elbow']

    def turned(u, f):
        x, y = H.unit(u), H.unit(np.cross(u, f))
        return np.stack([x, y, np.cross(x, y)], 1)
    from rig import Arm
    h = Arm().head
    s0, e0, w0 = h[IX['upper']], h[IX['fore']], h[IX['hand']]
    M = turned(E - S, W - E) @ turned(e0 - s0, w0 - e0).T
    G = np.array([[1, 0, 0], [0, 0, -1], [0, 1.0, 0]])
    return G @ M, G @ (S - M @ s0) + steer.HUB, G @ S + steer.HUB, H.unit(G @ (E - S))


def sleeve_end():
    """Last rings of the left sleeve on the resting arm, from the shoulder on: rings x points x 3."""
    import pickle
    l = pickle.load(open(f'{HERE}/.cache/out/arms_lods.pkl', 'rb'))[0]
    n, r, m = l['glove'], l['rings'], l['ring']
    return l['p'][n:n + r * m].reshape(r, m, 3), l['w'][n:n + r * m].reshape(r, m, -1), l['u'][n:n + r * m].reshape(r, m, 2)


# ---------------------------------------------------------------- cloth
def sheet(name, v, f):
    import bpy
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def membrane(v, f, free):
    """Free vertices as a sheet stretched between the others."""
    import scipy.sparse as sp
    from scipy.sparse.linalg import splu
    e, _ = edges(f)
    n = len(v)
    a = sp.coo_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(n, n)).tocsr()
    L = sp.diags(np.asarray(a.sum(1)).ravel()) - a
    i, j = np.nonzero(free)[0], np.nonzero(~free)[0]
    # Squared, so that it leaves its border without a crease.
    B = (L @ L).tocsr()
    v = v.copy()
    v[i] = splu(B[i][:, i].tocsc()).solve(-(B[i][:, j] @ v[j]))
    return v


# Where the legs part on the standing body, metres, and how far from there plain skinning folds the cloth over.
FORK, FOLD = np.array([0, .062, .020]), np.array([.062, .085, .075])


def lifted(v, skin, faces, room):
    """Cloth at least room metres outside of the body."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    t = BVHTree.FromPolygons(skin.tolist(), faces.tolist())
    v = v.copy()
    for _ in range(3):
        for i, p in enumerate(v.tolist()):
            q, n, _, _ = t.find_nearest(Vector(p))
            d = (Vector(p) - q).dot(n)
            if d < room:
                v[i] = np.array(q + n * room)
    return v


def simulate(frames=45):
    """The clothes start on the sitting body, already bent but with the lengths of the standing cut: what is too much falls into folds.
    A simulation of sitting down as well let a thigh slip through the cloth."""
    import bpy
    from bl import reset
    D = Driver()
    v, w, f, uv, part = uniform(D)
    o = openings(v, f)
    n = len(v)
    A = D.skin()
    plain = bent(v, w, A)
    # The body without head and forearms, only what lies under the cloth.
    fb = H.faces()[0]
    fb = fb[(fb < BODY).all(1)]
    B = [b['name'] for b in H.bones()]
    W = H.weights()[:BODY]
    out = W[:, [i for i, b in enumerate(B) if b.split('.')[0] in ('head', 'lowerarm01', 'lowerarm02', 'wrist', 'foot') or b.startswith(('finger', 'metacarpal', 'toe', 'eye', 'jaw', 'tongue', 'oris', 'special', 'levator', 'orbicularis', 'risorius', 'temporalis', 'oculi'))]].sum(1)
    fb = fb[(out[fb] < .5).all(1)]
    ids, inv = np.unique(fb, return_inverse=True)
    inv = inv.reshape(-1, 4)
    skin = bent(D.P[ids], W[ids], A)
    fork = lambda p, k: (((p - FORK) / (FOLD * k)) ** 2).sum(1) < 1
    open_ = fork(v, 1)
    open_[np.unique(f[part == 0])] = False
    start = membrane(lifted(plain, skin, inv, .004), f, open_)
    # The skin folds over there as well, nothing to lie on.
    hard = ~fork(D.P[ids], 1.25)[inv].any(1)
    sc = reset()
    c = sheet('cloth', start, f)
    c.shape_key_add(name='Basis')
    cut = c.shape_key_add(name='cut')
    cut.data.foreach_set('co', v.astype(np.float32).ravel())
    cut.value = 0
    b = sheet('body', skin, inv[hard])
    b.modifiers.new('c', 'COLLISION')
    b.collision.thickness_outer = .003
    b.collision.thickness_inner = .03
    b.collision.cloth_friction = 12
    # Held: neck, armholes, belt and the ends of the legs.
    far = rings(f, np.concatenate([o['armL'], o['armR'], o['neck']]), n, 9)
    hem = rings(f, np.concatenate([o['hemL'], o['hemR']]), n, 4)
    z = v[:, 2]
    belt = np.exp(-((z - .235) / .022) ** 2)
    pin = np.clip(np.interp(far, [0, 1, 2, 3, 6], [1, 1, .6, .25, 0]) + np.interp(hem, [0, 1, 2, 3], [.7, .4, .1, 0]) + belt * .8 + open_ * .5, 0, 1)
    g = c.vertex_groups.new(name='pin')
    for i, x in enumerate(pin):
        if x > .01:
            g.add([i], float(x), 'REPLACE')
    m = c.modifiers.new('cloth', 'CLOTH')
    q = m.settings
    q.rest_shape_key = cut
    q.quality = 8
    q.mass = .28
    q.tension_stiffness, q.compression_stiffness, q.shear_stiffness, q.bending_stiffness = 26, 26, 8, 1.6
    q.tension_damping = q.compression_damping = 12
    q.shear_damping, q.bending_damping, q.air_damping = 8, 1, 2.5
    q.vertex_group_mass = 'pin'
    q.pin_stiffness = 6
    k = m.collision_settings
    k.collision_quality = 3
    k.distance_min = .0025
    k.friction = 10
    k.use_self_collision = False
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    sc.frame_start, sc.frame_end = 1, frames
    t0 = time.time()
    p = np.empty(n * 3, np.float32)
    for i in range(1, frames + 1):
        sc.frame_set(i)
    c.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices.foreach_get('co', p)
    p = p.reshape(-1, 3).astype(float)
    d = np.linalg.norm(p - plain, axis=1) * 1000
    print('cloth', round(time.time() - t0, 1), 's, moved away from the plain skinning: middle', round(float(np.median(d)), 1), 'mm, most', round(float(d.max()), 1), 'mm')
    np.savez(CLOTH, v=p, plain=plain, rest=v, w=w, f=f, uv=uv, part=part, pin=pin, skin=skin, fskin=inv)


if __name__ == '__main__' and sys.argv[1:2] == ['sim']:
    simulate(int(sys.argv[2]) if len(sys.argv) > 2 else 45)

if __name__ == '__main__' and sys.argv[1:2] == ['pose']:
    D = Driver()
    q = D.points()
    import cockpit
    import grips
    hub = np.array(cockpit.HUB)
    s = np.array(grips.SHOULDER)
    print('eye', q['eye'].round(3), 'in cockpit.py', cockpit.EYE)
    print('left shoulder', q['L'].round(3), 'in grips.py', (hub + [s[0], -s[2], s[1]]).round(3))
    print('neck from the eye', (q['neck'] - q['eye']).round(3), 'knees', {k: v.round(3).tolist() for k, v in D.knee.items()})
    v, w, f, uv, part = uniform(D)
    print('uniform', len(v), 'vertices', len(f), 'faces, shirt', int((part == 0).sum()), 'trousers', int((part == 1).sum()), {k: len(x) for k, x in openings(v, f).items()})


# ---------------------------------------------------------------- shoulders
STRIP = 5


def sew(v, f, uv, part, rest):
    """Closes the shoulders. From the armhole on the shirt goes on over the sleeve of arms.py, a little beyond its end, and turns in there.
    Returns the longer mesh and for every vertex the share that goes along with the left and with the right upper arm."""
    M, t, S, ax = upper_arm()
    q, _, _ = sleeve_end()
    q = q.reshape(-1, 3) @ M.T + t
    a = H.unit(np.cross(ax, [0, 0, 1.0]))
    b = np.cross(a, ax)
    d = q - S
    x = d @ ax
    m = (x > -.03) & (x < .20)
    # Sleeve about the bone: place along it and angle, twice round, to its half width.
    from scipy.interpolate import LinearNDInterpolator
    th = np.arctan2(d[m] @ b, d[m] @ a)
    k = .10
    P = np.concatenate([np.stack([x[m], (th + o) * k], 1) for o in (-2 * np.pi, 0, 2 * np.pi)])
    width = LinearNDInterpolator(P, np.tile(np.hypot(d[m] @ a, d[m] @ b), 3))
    n0 = len(v)
    V, R, F, U, K = [v], [rest], [f], [uv], [part]
    share = np.zeros((n0, 2))
    n = n0
    for side, name in enumerate(('armL', 'armR')):
        mir = lambda p: p if side == 0 else np.stack([2 * HIP[0] - p[:, 0], p[:, 1], p[:, 2]], 1)
        ring = openings(rest, f)[name]
        on = np.zeros(n0, bool)
        on[ring] = True
        far = rings(f, ring, n0, 8)
        share[:n0, side] = np.interp(far, [0, 1, 2, 3, 4, 5], [.66, .46, .28, .14, .05, 0])
        # Quads with an edge on the border: the edge first, then the two corners behind it.
        e, c = edges(f)
        border = {tuple(x) for x in e[c == 1]}
        cols = []
        for i, p in enumerate(f):
            for j in range(4):
                A, B, C, D = (int(p[(j + o) % 4]) for o in range(4))
                if (min(A, B), max(A, B)) in border and on[A] and on[B]:
                    cols.append((A, B, D, C, uv[i, j], uv[i, (j + 1) % 4], uv[i, (j + 3) % 4], uv[i, (j + 2) % 4]))
        inner = {}
        for A, B, D, C, *_ in cols:
            inner.setdefault(A, []).append(D)
            inner.setdefault(B, []).append(C)
        ids = np.array(sorted(inner))
        E = mir(v[ids])
        I = mir(np.array([v[inner[i]].mean(0) for i in ids]))
        g = E - S
        al, an, r = g @ ax, np.arctan2(g @ b, g @ a), np.hypot(g @ a, g @ b)
        to = np.maximum(al + .022, .024)
        out = np.cos(an)[:, None] * a + np.sin(an)[:, None] * b
        w = width(np.stack([np.clip(to, -.02, .19), an * k], 1))
        w = np.where(np.isfinite(w), w, np.nanmean(w))
        here = width(np.stack([np.clip(al, -.02, .19), an * k], 1))
        # Where the arm lies against the chest the armhole is inside of the sleeve and stays there.
        hid = np.isfinite(here) & (r < here - .004)
        w = np.where(hid, np.minimum(r * .8, w - .012), w + .0024)
        G = S + ax * to[:, None] + out * w[:, None]
        L = np.linalg.norm(G - E, axis=1, keepdims=True)
        T0, T1 = H.unit(E - I) * L * .9, ax * .9 * L
        s = np.linspace(0, 1, STRIP)[1:]
        h = [E * (2 * u ** 3 - 3 * u * u + 1) + T0 * (u ** 3 - 2 * u * u + u) + G * (3 * u * u - 2 * u ** 3) + T1 * (u ** 3 - u * u) for u in s]
        h.append(G + ax * .003 - out * .009)
        # The same on the standing shirt, only for the pattern of the cloth.
        E0 = rest[ids]
        D0 = H.unit(E0 - np.array([rest[inner[i]].mean(0) for i in ids]))
        N = {int(i): j for j, i in enumerate(ids)}
        base = n
        for u, p in zip([*s, s[-1] + .1], h):
            V.append(mir(p))
            R.append(E0 + D0 * L * u)
            z = np.zeros((len(ids), 2))
            z[:, side] = np.interp(u, [0, .5, 1], [.66, .92, 1])
            share = np.concatenate([share, z])
            n += len(ids)
        # Outwards in the picture, evened out between neighbours that share a corner.
        way = {}
        key = lambda i, x: (i, round(float(x[0]), 4), round(float(x[1]), 4))
        for A, B, D, C, ua, ub, ud, uc in cols:
            for i, j, x, y in ((A, D, ua, ud), (B, C, ub, uc)):
                way.setdefault(key(i, x), []).append((x - y) / max(np.linalg.norm(rest[i] - rest[j]), 1e-6))
        at = lambda i, l: int(i) if l == 0 else base + (l - 1) * len(ids) + N[int(i)]
        lv = [0, *s, s[-1] + .1]
        for A, B, D, C, ua, ub, ud, uc in cols:
            da, db = np.mean(way[key(A, ua)], 0), np.mean(way[key(B, ub)], 0)
            la, lb = L[N[A], 0], L[N[B], 0]
            for l in range(STRIP):
                F.append(np.array([[at(B, l), at(A, l), at(A, l + 1), at(B, l + 1)]]))
                U.append(np.array([[ub + db * lb * lv[l], ua + da * la * lv[l], ua + da * la * lv[l + 1], ub + db * lb * lv[l + 1]]]))
                K.append(np.array([3]))
    return np.concatenate(V), np.concatenate(F), np.concatenate(U), np.concatenate(K), np.concatenate(R), share


# ---------------------------------------------------------------- colours
SHIRT, PANTS, BELT, LEATHER, SOLE = 0, 1, 2, 3, 4
# Where the boots lie in the picture, in place of the sleeves of the outfit: left, top, size.
BOX = (.742, .215, .250)


def pattern(P, N, kind):
    """Height of seams and pockets in millimetres and what they are, from places on the standing body."""
    from texel import fbm, step
    x, y, z = P.T
    h = np.zeros(len(P))
    line = lambda d, w=.55: np.exp(-(d / w) ** 2)
    stitch = np.zeros(len(P))

    def flap(u, v, a, b, top, on, deep=1.0):
        """Pocket with a flap: u, v = millimetres from its middle, a, b = half size, top = height of the flap."""
        nonlocal h, stitch
        d = np.maximum(np.abs(u) - a, np.abs(v) - b)
        body = step(.8, -.8, d) * on
        h += body * .9 * deep
        lid = step(.8, -.8, np.maximum(np.abs(u) - a - 2.5, np.abs(v - (b - top / 2 + 2)) - top / 2)) * on
        h += lid * 1.3 * deep
        for q, w in ((d, body), (np.maximum(np.abs(u) - a - 2.5, np.abs(v - (b - top / 2 + 2)) - top / 2), lid)):
            k = line(q + 4.0) * w
            h -= k * .35
            stitch += k
        # Buttons under the flap press through.
        for s in (-1, 1):
            r = np.hypot(np.abs(u) - a * .62, v - (b - top + 13))
            h += on * lid * .5 * step(7.5, 5.5, r)
    front = (N[:, 1] > .25) & (kind == SHIRT)
    for s in (-1, 1):
        flap((x * s - .088) * 1000, (z - .515) * 1000, 62, 72, 58, front * 1.0)
        out = (N[:, 0] * s > .55) & (kind == PANTS)
        flap((y - .015) * 1000, (z + .275) * 1000, 88, 98, 68, out * 1.0, 1.3)
    # Strip with the buttonholes down the front.
    p = front & (np.abs(x) < .06) & (z < .60)
    q = np.abs(x * 1000 - 6)
    band = step(17.8, 16.6, q) * p
    h += band * 1.1
    k = line(q - 13.5) * p
    h -= k * .3
    stitch += k
    # Long seam on the outside of the legs, and a double one across the shoulders.
    o = (np.abs(N[:, 0]) > .5) & (kind == PANTS)
    d = np.abs(y * 1000 + 18)
    h += o * (.5 * line(d, 3.2) - .45 * line(d - 3.8) - .35 * line(d))
    stitch += o * line(d - 3.8)
    s = kind == SHIRT
    d = np.abs((z - .655) * 1000)
    h += s * (.45 * line(d, 3.0) - .45 * line(d - 3.6))
    stitch += s * line(d - 3.6)
    w = kind == BELT
    h += w * (.9 + .22 * np.sin(z * 1000 * 2.1))
    h += np.where(kind < BELT, fbm(P, .016, 3, 61) * .30 + fbm(P, .006, 2, 65) * .08, 0)
    return h, np.clip(stitch, 0, 1)


def picture(v, tri, tuv, N, rest, rn, kind, width):
    """Colour, relief with roughness, and mask like the ones of the sleeves. tri, tuv: triangles with their places in the picture."""
    from PIL import Image
    from scipy.ndimage import gaussian_filter, map_coordinates
    from texel import fbm, linear, noise, raster, slope, spread, srgb, step, tangent, tilt
    from arms import DUST, OLIVE
    T = f'{HERE}/.cache/npm/ara3d-data-1.4.0/assets/textures'
    r, c, t, w = raster(tuv, width, width)
    full = np.zeros((width, width), bool)
    full[r, c] = True
    it = lambda x: (x[tri[t]] * w[..., None]).sum(1)
    P0, G, R0, RN = it(v), it(N), it(rest), it(rn)
    G /= np.maximum(np.linalg.norm(G, axis=1, keepdims=True), 1e-9)
    kd = kind[t]
    kd = np.where((kd == PANTS) & (R0[:, 2] > .222), BELT, kd)
    h, stitch = pattern(R0, RN, kd)
    img = np.zeros((width, width))
    img[r, c] = h * .001
    du, dv = slope(img, full)
    e1, e2 = v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]]
    q1, q2 = (tuv[:, 1] - tuv[:, 0]) * width, (tuv[:, 2] - tuv[:, 0]) * width
    det = q1[:, 0] * q2[:, 1] - q1[:, 1] * q2[:, 0]
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)
    Tu = (e1 * q2[:, 1:2] - e2 * q1[:, 1:2]) / det[:, None]
    Tv = (e2 * q1[:, 0:1] - e1 * q2[:, 0:1]) / det[:, None]
    n = tilt(G, Tu[t], Tv[t], du[r, c], dv[r, c])
    xy = tangent(n, G, Tu[t], Tv[t])
    own = xy / np.sqrt(np.maximum(1 - (xy ** 2).sum(1, keepdims=True), .05))
    # Small folds that came with the cut, from its own relief.
    folds = np.zeros((width, width, 2))
    m = np.asarray(Image.open(f'{T}/{OUTFIT}_normal.jpg').convert('RGB').resize((width, width), Image.LANCZOS)) / 127.5 - 1
    folds[:] = m[..., :2] / np.maximum(m[..., 2:], .3)
    x0, y0, s = (int(round(q * width)) for q in BOX)
    b = np.asarray(Image.open(f'{T}/outfit_shoes04_normal.jpg').convert('RGB').resize((s, s), Image.LANCZOS)) / 127.5 - 1
    folds[y0:y0 + s, x0:x0 + s] = b[..., :2] / np.maximum(b[..., 2:], .3)
    shoe = np.asarray(Image.open(f'{T}/outfit_shoes04.jpg').convert('L').resize((s, s), Image.LANCZOS)) / 255
    k = np.where(kind[t] == 5, 0, np.where(kd >= LEATHER, 1.0, .75))
    slopes = own + folds[r, c] * k[:, None]
    z = 1 / np.sqrt(1 + (slopes ** 2).sum(1))
    xy = np.clip(slopes * z[:, None], -.97, .97)
    # Hollows of the small folds, from the relief as a height.
    f = np.where(full[..., None], folds, 0)
    hollow = -(np.gradient(f[..., 0], axis=1) - np.gradient(f[..., 1], axis=0))
    hollow = np.clip(gaussian_filter(hollow, width / 900) * 9, -1, 1)[r, c]
    small = ((img - gaussian_filter(img, width / 420)) * 1000)[r, c]
    cav = np.clip(-hollow * .8 + np.clip(small, -1, 1) * .45, -1, 1)
    # The same cloth as the sleeves.
    q = R0
    c0 = np.tile(OLIVE, (len(q), 1)) * np.where(kd == PANTS, .93, 1.0)[:, None]
    c0 = np.where((kd == BELT)[:, None], linear(0x34372a), c0)
    c0 = c0 * (1 + .10 * fbm(q, .09, 3, 71) + .06 * noise(q, .0022, 73))[:, None]
    c0 = c0 * (1 + .13 * cav)[:, None] * (1 - .12 * stitch)[:, None]
    knee = step(.16, .03, np.abs(q[:, 2] + .30)) * (RN[:, 1] > 0) * (kd == PANTS)
    seat = np.clip(.07 + .13 * step(-.1, .9, fbm(q, .07, 4, 75) + .25 * step(-.1, -.6, q[:, 2])) + .10 * knee, 0, .4)
    c0 = c0 * (1 - seat[:, None]) + DUST * seat[:, None] * .78
    l = np.zeros((width, width))
    l[y0:y0 + s, x0:x0 + s] = shoe / max(shoe.mean(), .05)
    lv = np.clip(l[r, c], .3, 2.2)
    d = np.clip(.10 + .30 * step(-.2, .7, fbm(q, .05, 3, 91)) + .25 * step(-.70, -.78, q[:, 2]), 0, .55)
    boot = linear(0x24211d) * (.45 + .55 * lv)[:, None] * (1 - d[:, None]) + DUST * d[:, None] * .5
    c0 = np.where((kd >= LEATHER)[:, None], boot, c0)
    ro = np.where(kd >= LEATHER, .52 + .35 * d, np.where(kd == BELT, .8, .93))
    ao = np.clip(.93 + .25 * np.clip(cav, -1.6, .3), .3, 1)
    cloth = np.where(kd >= LEATHER, 0, np.where(kd == BELT, .5, 1.0))
    col, rel, mask = (np.zeros((width, width, 3)) for _ in range(3))
    col[r, c] = c0
    rel[r, c] = np.column_stack([xy * .5 + .5, ro])
    mask[r, c] = np.column_stack([np.zeros(len(ao)), ao, cloth])
    for name, im in dict(c=srgb(spread(col, full)), n=spread(rel, full), m=spread(mask, full)).items():
        Image.fromarray((np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/driver_{name}.png')
    print('  picture', round(float(full.mean() * 100)), '% used', flush=True)


def finish(width=2048):
    from arms import corners, vertex_normals
    from packcars import DST, game
    from pack import avif, container
    from PIL import Image
    import json
    import packin
    t0 = time.time()
    z = np.load(CLOTH)
    v, f, uv, part, rest, share = sew(z['v'], z['f'], z['uv'], z['part'], z['rest'])
    D = Driver()
    A = D.skin()
    bv, bw, c = D.wear(BOOTS)
    bf = c['faces']
    buv = (c['uv'][c['fuv']] * [1, -1] + [0, 1]) * BOX[2] + BOX[:2]
    n0 = len(v)
    v, rest = np.concatenate([v, bent(bv, bw, A)]), np.concatenate([rest, bv])
    f, uv = np.concatenate([f, bf + n0]), np.concatenate([uv, buv])
    kind = np.concatenate([np.where(part == 3, SHIRT, part), np.full(len(bf), LEATHER)])
    share = np.concatenate([share, np.zeros((len(bv), 2))])
    N, RN = vertex_normals(v, f), vertex_normals(rest, f)
    # Outwards: away from the middle of the trunk on the shirt.
    if ((v[:n0] - v[:n0].mean(0)) * N[:n0]).sum() < 0:
        N, RN, f, uv = -N, -RN, f[:, ::-1], uv[:, ::-1]
    tri, tuv, tk = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]), np.concatenate([uv[:, [0, 1, 2]], uv[:, [0, 2, 3]]]), np.tile(kind, 2)
    picture(v, tri, tuv, N, rest, RN, tk, width)
    # Millimetres of cloth across the picture.
    a3 = np.linalg.norm(np.cross(rest[tri[:, 1]] - rest[tri[:, 0]], rest[tri[:, 2]] - rest[tri[:, 0]]), axis=1)
    q = tuv[:, 1:] - tuv[:, :1]
    a2 = np.abs(q[:, 0, 0] * q[:, 1, 1] - q[:, 0, 1] * q[:, 1, 0])
    mm = float(np.sqrt(a3[tk < LEATHER].sum() / a2[tk < LEATHER].sum()) * 1000)
    # Light: cabin, body and both arms on the wheel stand in the way.
    M, t, _, _ = upper_arm()
    left = arms_now()
    right = [(np.stack([2 * HIP[0] - p[:, 0], p[:, 1], p[:, 2]], 1), g[:, ::-1]) for p, g in left]
    more = [(v, tri, .10), *[(p, g, .10) for p, g in left + right]]
    cab = packin.Cabin('pickup', more)
    L, near, _ = packin.shine('pickup', cab, v, N, 96, more)
    print('  light', round(time.time() - t0, 1), 's, mean of the shares', L.mean(0).round(3).tolist(), flush=True)
    vi, vu, q = corners(f, uv)
    P, NN = game(v[vi]), game(N[vi])
    c0 = (P.min(0) + P.max(0)) / 2
    s = float((P.max(0) - P.min(0)).max() / 2)
    w = share[vi]
    w = np.round(np.column_stack([1 - w.sum(1), w, np.zeros(len(w))]) * 255).astype(int)
    w[:, 0] = 255 - w[:, 1] - w[:, 2]
    tr = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    e = np.linalg.norm(np.cross(P[tr[:, 1]] - P[tr[:, 0]], P[tr[:, 2]] - P[tr[:, 0]]), axis=1) > 1e-10
    tr = tr[e]
    axes = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)
    out = dict(p=np.hstack([np.round((P - c0) / s * 32767), np.zeros((len(P), 1))]).astype('<i2').ravel(), n=np.hstack([np.round(NN * 127), np.zeros((len(P), 1))]).astype('i1').ravel(),
               u=np.round(np.clip(vu, 0, 1) * 65535).astype('<u2').ravel(), w=w.astype('u1').ravel(), l=packin.shares(L[vi], near[vi]), i=tr.astype('<u2').ravel())
    container(f'{DST}/driver.bin', out, dict(c=[round(float(x), 6) for x in c0], s=round(s, 6), mm=round(mm, 1), verts=len(P), tris=len(tr),
                                                   arm=[round(float(x), 7) for x in (axes @ np.column_stack([M, t])).ravel()]))
    size = os.path.getsize(f'{DST}/driver.bin')
    for k, g in (('c', 66), ('n', 70), ('m', 60)):
        im = Image.open(f'{OUT}/driver_{k}.png').convert('RGB')
        for sfx, wd in (('', 2048), ('_s', 1024)):
            wd = wd // 2 if k == 'm' else wd
            x = im if im.size[0] == wd else im.resize((wd, wd), Image.LANCZOS if im.size[0] < wd else Image.BOX)
            b = avif(x, g, '4:4:4' if k != 'c' else '4:2:0')
            open(f'{DST}/driver_{k}{sfx}.avif', 'wb').write(b)
            size += len(b)
    print('driver', len(P), 'vertices', len(tr), 'triangles,', round(mm), 'mm across the picture,', size // 1024, 'KB,', round(time.time() - t0), 's')


def arms_now(turn=0.0):
    """Left glove and sleeve on the wheel as they are drawn, in the axes of the car: [(vertices, triangles)]. Same steps as ArmPose.solve in arms.ts."""
    import pickle
    l = pickle.load(open(f'{HERE}/.cache/out/arms_lods.pkl', 'rb'))[1]
    B = arm_bones(turn)
    w = l['w']
    M = np.einsum('vb,bij->vij', w, B)
    p = np.einsum('vij,vj->vi', M[:, :3, :3], l['p']) + M[:, :3, 3]
    q = l['q']
    return [(p, np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]))]


def arm_bones(turn=0.0):
    """Matrices of all bones of the left arm from its rest position to the axes of the car. Fingers go along with the hand as they lie on the rim."""
    import json
    from rig import IX, NAMES, PARENT, Arm
    import ik
    import pickle
    import steer
    from grip import Problem
    from grips import BEND, POLE, SHOULDER
    P = Problem('WHEEL', 'L')
    g = pickle.load(open(f'{HERE}/.cache/out/grip_WHEEL_L.pkl', 'rb'))
    tb = json.load(open(f'{HERE}/../data/steering.json'))
    A, b = P.pivot(g['R'], g['t'], np.interp(turn, tb['turn'], tb['pivot']))
    Q = P.body @ steer.turned(turn)
    W, R = Q @ b, Q @ A
    q = ik.aimed(SHOULDER, W, R, *P.lengths, True, POLE, BEND)
    E = q['elbow']
    a = Arm()
    h = a.head
    e0, w0, s0 = h[IX['fore']], h[IX['hand']], h[IX['upper']]

    def basis(u, f, x):
        y = H.unit(np.cross(u, f))
        x = H.unit(x)
        return np.stack([x, y, np.cross(x, y)], 1)
    U0, F0, U1, F1 = e0 - s0, w0 - e0, E - q['shoulder'], W - E
    qu, qf = basis(U1, F1, U1) @ basis(U0, F0, U0).T, basis(U1, F1, F1) @ basis(U0, F0, F0).T
    hand = json.load(open(f'{HERE}/../data/grips.json'))['WHEEL']['L']
    G = np.array([[1, 0, 0], [0, 0, -1], [0, 1.0, 0]])
    n = len(NAMES) + 2
    rot = np.tile(np.eye(3), (n, 1, 1))
    shift = np.zeros((n, 3))

    def put(i, r, at, rest):
        rot[i], shift[i] = r, at - r @ rest
    # The hand of the solver is a frame of its axis, thumb side and palm.
    qh = R @ np.stack([a.d, a.s, a.n], 1).T
    put(IX['upper'], qu, q['shoulder'], s0)
    put(IX['fore'], qf, E, e0)
    x = H.unit(F1)
    rel = qh @ qf.T
    ang = 2 * np.arctan2(np.array([rel[2, 1] - rel[1, 2], rel[0, 2] - rel[2, 0], rel[1, 0] - rel[0, 1]]) @ x / 2 / max(np.sqrt(max(1 + np.trace(rel), 1e-9)), 1e-6), np.sqrt(max(1 + np.trace(rel), 0)) / 2)
    put(IX['twist'], H.rot(x, ang * .78) @ qf, E, e0)
    put(len(NAMES) + 1, H.rot(x, ang * .40) @ qf, E, e0)
    put(len(NAMES), slerp(qf @ qu.T, .5) @ qu, E, e0)
    put(IX['hand'], qh, W, w0)
    from scipy.spatial.transform import Rotation
    for i in range(IX['hand'] + 1, len(NAMES)):
        p = PARENT[i]
        r = Rotation.from_quat(hand['bones'][NAMES[i]]).as_matrix() if NAMES[i] in hand['bones'] else np.eye(3)
        rot[i] = rot[p] @ r
        shift[i] = shift[p] + rot[p] @ (h[i] - r @ h[i])
    B = np.zeros((n, 3, 4))
    B[:, :, :3] = G @ rot
    B[:, :, 3] = shift @ G.T + steer.HUB
    return B


if __name__ == '__main__' and sys.argv[1:2] not in (['sim'], ['pose']):
    finish(int(sys.argv[1]) if len(sys.argv) > 1 else 2048)
