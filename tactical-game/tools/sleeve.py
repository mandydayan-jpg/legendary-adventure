"""Sleeve of the uniform. A tube is laid around the measured arm, from the cuff over the elbow to the shoulder, and a cloth simulation puts it in folds.
It keeps to the arm: the width at every place is the width of the arm plus a few millimetres, so it cannot flare. usage: python sleeve.py (writes the cache)"""
import math, os
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.ndimage import gaussian_filter
import human as H
from bl import reset
from glove import from_blender, mesh, normals
from rig import IX, Arm

CACHE = f'{os.path.dirname(os.path.abspath(__file__))}/.cache/out/arm_sleeve.npz'
AROUND, ALONG = 64, 122
START, CORNER = .010, .055
# The cuff slides up a little and turns, as on an arm that is in use. That is where the folds come from.
SLIDE, TWIST = .030, math.radians(26)


class Line:
    """Middle line of the arm: s = way from the wrist towards the shoulder in metres."""

    def __init__(self, a):
        self.W, self.E, self.S = a.head[IX['hand']], a.head[IX['fore']], a.head[IX['upper']]
        self.L1, self.L2 = np.linalg.norm(self.E - self.W), np.linalg.norm(self.S - self.E)
        self.d1, self.d2 = H.unit(self.E - self.W), H.unit(self.S - self.E)
        self.axis = H.unit(np.cross(self.d1, self.d2))
        self.end = self.L1 + self.L2 * .97

    def at(self, s):
        """Point and direction. The corner at the elbow is rounded."""
        u = (s - (self.L1 - CORNER)) / (2 * CORNER)
        if u <= 0:
            return self.W + self.d1 * s, self.d1
        if u >= 1:
            return self.E + self.d2 * (s - self.L1), self.d2
        A, B = self.E - self.d1 * CORNER, self.E + self.d2 * CORNER
        return (1 - u) ** 2 * A + 2 * u * (1 - u) * self.E + u * u * B, H.unit((1 - u) * (self.E - A) + u * (B - self.E))


def ease(s, L):
    return np.interp(s, [0, .05, .16, L.L1, L.L1 + .08, L.end], [.0060, .0070, .0070, .0075, .0080, .0080])


def least(s, L):
    """A sleeve is cut straighter than an arm: it does not follow the narrow wrist all the way."""
    return np.interp(s, [0, .035, .10, .18, L.L1, L.end], [.0305, .0325, .0375, .0420, .0450, .0450])


def shape(a):
    """Rings around the arm: middle, radius of the skin, points of the resting sleeve."""
    L = Line(a)
    f, _, _ = H.faces()
    f = f[(f < 13380).all(1)]
    f = f[(a.share[f] > .3).all(1)]
    tree = BVHTree.FromPolygons(a.P[:13380].tolist(), f.tolist())
    s = np.linspace(START, L.end, ALONG)
    th = np.arange(AROUND) / AROUND * 2 * math.pi
    C, U, V, R = [], [], [], np.zeros((ALONG, AROUND))
    for i, x in enumerate(s):
        c, t = L.at(x)
        u, v = L.axis, np.cross(t, L.axis)
        for _ in range(4):
            hit = np.array([tree.ray_cast(Vector(c), Vector(u * math.cos(q) + v * math.sin(q)), .12)[3] or np.nan for q in th])
            m = np.nan_to_num(hit, nan=np.nanmean(hit) if np.isfinite(hit).any() else .05)
            c = c + (u * (m * np.cos(th)).mean() + v * (m * np.sin(th)).mean())
        C.append(c)
        U.append(u)
        V.append(v)
        R[i] = m
    C = np.array(C)
    # The middle moves smoothly, the radius is measured again from there.
    C = gaussian_filter(C, (4, 0), mode='nearest')
    for i in range(ALONG):
        hit = np.array([tree.ray_cast(Vector(C[i]), Vector(U[i] * math.cos(q) + V[i] * math.sin(q)), .12)[3] or np.nan for q in th])
        R[i] = np.where(np.isfinite(hit), hit, np.nanmean(hit))
    U, V = np.array(U), np.array(V)
    smooth = gaussian_filter(R, (3, 3), mode=('nearest', 'wrap'))
    r = np.maximum(smooth, R * .985) + ease(s, L)[:, None]
    b = least(s, L)[:, None]
    r = np.where(r < b, r * .25 + b * .75, r)
    r = gaussian_filter(r, (2, 2), mode=('nearest', 'wrap'))
    ring = lambda q: C[:, None] + U[:, None] * (np.cos(th)[None, :, None] * q[..., None]) + V[:, None] * (np.sin(th)[None, :, None] * q[..., None])
    return L, s, th, C, U, V, R, r, ring(r), f


def grid_faces(n, m, cap=False):
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m), indexing='ij')
    k = (j + 1) % m
    return np.stack([i * m + j, i * m + k, (i + 1) * m + k, (i + 1) * m + j], -1).reshape(-1, 4)


def simulate(a, frames=44):
    L, s, th, C, U, V, R, r, P, arm_faces = shape(a)
    sc = reset()
    o = mesh(P.reshape(-1, 3), grid_faces(ALONG, AROUND), None, 'sleeve')
    body = mesh(a.P[:13380], arm_faces, None, 'arm')
    m = body.modifiers.new('s', 'SUBSURF')
    m.levels = 1
    body.modifiers.new('c', 'COLLISION')
    body.collision.thickness_outer = .0018
    body.collision.thickness_inner = .004
    body.collision.cloth_friction = 6
    pin = o.vertex_groups.new(name='pin')
    for i in range(ALONG):
        w = 1.0 if i < 5 or i >= ALONG - 3 else 0.0
        if w:
            pin.add([int(x) for x in range(i * AROUND, (i + 1) * AROUND)], w, 'REPLACE')
    o.shape_key_add(name='Basis')
    key = o.shape_key_add(name='cuff')
    t = L.d1
    for i in range(5):
        for j in range(AROUND):
            q = H.rot(t, TWIST) @ (P[i, j] - C[i]) + C[i] + t * SLIDE
            key.data[i * AROUND + j].co = (q[0], -q[2], q[1])
    for f, v in ((1, 0.0), (int(frames * .6), 1.0)):
        key.value = v
        key.keyframe_insert('value', frame=f)
    c = o.modifiers.new('cloth', 'CLOTH')
    q = c.settings
    q.quality = 6
    q.mass = .25
    q.tension_stiffness = q.compression_stiffness = 22
    q.shear_stiffness = 6
    q.bending_stiffness = 9
    q.tension_damping = q.compression_damping = 8
    q.shear_damping = 5
    q.bending_damping = 1
    q.air_damping = 3
    q.vertex_group_mass = 'pin'
    q.shrink_min = -.075
    q.effector_weights.gravity = .1
    k = c.collision_settings
    k.collision_quality = 3
    k.distance_min = .002
    k.use_self_collision = False
    c.point_cache.frame_start, c.point_cache.frame_end = 1, frames
    sc.frame_start, sc.frame_end = 1, frames
    for f in range(1, frames + 1):
        sc.frame_set(f)
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    v = np.empty(len(e.data.vertices) * 3, np.float32)
    e.data.vertices.foreach_get('co', v)
    v = from_blender(v.reshape(-1, 3).astype(float)).reshape(ALONG, AROUND, 3)
    return dict(v=v, rest=P, C=C, U=U, V=V, R=R, r=r, s=s, L1=L.L1, end=L.end)


def radii(z):
    """Distance of the cloth from the middle line, ring by ring."""
    d = z['v'] - z['C'][:, None]
    x, y = (d * z['U'][:, None]).sum(2), (d * z['V'][:, None]).sum(2)
    return np.hypot(x, y)


if __name__ == '__main__':
    import time
    t = time.time()
    z = simulate(Arm())
    np.savez(CACHE, **z)
    q = radii(z)
    print('seconds', round(time.time() - t, 1))
    for i in range(0, ALONG, 12):
        print(f"{z['s'][i] * 1000:5.0f} mm from the wrist: skin {z['R'][i].mean() * 1000:5.1f}  resting {z['r'][i].mean() * 1000:5.1f}  cloth mean {q[i].mean() * 1000:5.1f}  min {q[i].min() * 1000:5.1f}  max {q[i].max() * 1000:5.1f}")
    k = z['s'] < z['L1'] - .02
    print('forearm: widest / narrowest ring', round(float(q[k].mean(1).max() / q[k].mean(1).min()), 3))
