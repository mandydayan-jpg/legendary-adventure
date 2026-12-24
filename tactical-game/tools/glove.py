"""Surface of the gloved left hand in the rest position of the arm: vertices, faces and skin weights. Cached for the grip solver and the final mesh."""
import os
import bpy
import numpy as np
import human as H
from bl import activate, apply_mods, reset
from rig import IX, NAMES, Arm

CACHE = f'{os.path.dirname(os.path.abspath(__file__))}/.cache/out/arm_glove.npz'
THICK = .0012
CUFF = .055


def to_blender(v):
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def from_blender(v):
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)


def mesh(v, f, w=None, name='m'):
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(v).tolist(), [], f.tolist())
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if w is not None:
        for j, n in enumerate(NAMES):
            g = o.vertex_groups.new(name=n)
            for i in np.nonzero(w[:, j] > 1e-4)[0]:
                g.add([int(i)], float(w[i, j]), 'REPLACE')
    return o


def read(o):
    me = o.data
    v = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', v)
    w = np.zeros((len(me.vertices), len(NAMES)))
    names = [g.name for g in o.vertex_groups]
    for p in me.vertices:
        for g in p.groups:
            if names[g.group] in IX:
                w[p.index, IX[names[g.group]]] = g.weight
    return from_blender(v.reshape(-1, 3).astype(float)), [tuple(p.vertices) for p in me.polygons], w / np.maximum(w.sum(1, keepdims=True), 1e-9)


def build(a):
    reset()
    fv, _, _ = H.faces()
    P = a.P[:13380]
    W, E = a.head[IX['hand']], a.head[IX['fore']]
    back = (P - W) @ H.unit(E - W)
    keep = (a.share > .5) & (back < CUFF + .012)
    f = fv[(fv < 13380).all(1)]
    f = f[keep[f].all(1)]
    ids, inv = np.unique(f, return_inverse=True)
    o = mesh(P[ids], inv.reshape(-1, 4), a.weight[ids], 'glove')
    m = o.modifiers.new('s', 'SUBSURF')
    m.levels = m.render_levels = 1
    apply_mods(o)
    v, faces, w = read(o)
    # A glove hides nails and creases: even out the fingers a little, then add the thickness of the material.
    n = len(v)
    q = np.array([(a_, b_) for p in faces for a_, b_ in zip(p, p[1:] + p[:1])])
    q = np.concatenate([q, q[:, ::-1]])
    deg = np.bincount(q[:, 0], minlength=n)
    fing = w[:, 8:].sum(1)
    for it in range(8):
        for k in (.42, -.44):
            s = np.zeros_like(v)
            np.add.at(s, q[:, 0], v[q[:, 1]])
            v += (s / deg[:, None] - v) * k * (.35 + .65 * fing)[:, None]
    nor = normals(v, faces)
    if ((v + nor * .001 - v.mean(0)) ** 2).sum() < ((v - nor * .001 - v.mean(0)) ** 2).sum():
        faces = [p[::-1] for p in faces]
        nor = -nor
    return v + nor * THICK, faces, w, nor


def normals(v, faces):
    f = np.array([p for p in faces if len(p) == 4])
    n = np.zeros_like(v)
    c = np.cross(v[f[:, 2]] - v[f[:, 0]], v[f[:, 3]] - v[f[:, 1]])
    for k in range(4):
        np.add.at(n, f[:, k], c)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def glove(fresh=False):
    if fresh or not os.path.exists(CACHE):
        v, f, w, n = build(Arm())
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        np.savez(CACHE, v=v, f=np.array(f), w=w, n=n)
    z = np.load(CACHE)
    return z['v'], z['f'], z['w'], z['n']


if __name__ == '__main__':
    v, f, w, n = glove(True)
    print('vertices', len(v), 'faces', len(f), 'size mm', ((v.max(0) - v.min(0)) * 1000).round(1))
