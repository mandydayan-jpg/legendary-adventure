"""Bakes the occlusion that a kit part has by itself (and by the opening it stands in) into its vertices."""
import numpy as np
from bl import bpy, OUT, reset
from kit import PARTS, WW, WH
from geo import G
from bake import mesh, run

reset()
P, N, I, col, where = [], [], [], [], {}
CP, CI, CN = [], [], []
k = ck = 0
x = 0.0
for n, p in PARTS.items():
    for lod, g in enumerate((p.near, p.far)):
        if g is None:
            continue
        m = g.merged()
        lo, hi = m[0].min(0), m[0].max(0)
        x += (hi[0] - lo[0]) / 2 + 4
        where[f'{n}:{lod}'] = (k, len(m[0]))
        P.append(m[0] + [x, 0, 0])
        N.append(m[1])
        I.append(m[8] + k)
        k += len(m[0])
        if n.startswith(('win_', 'door_', 'big_door')) and n not in ('win_frame', 'door_frame', 'win_bars'):
            w, h = (WW, WH) if n.startswith('win') else (hi[0] - lo[0], hi[1])
            c = G()
            a, e, z = -w / 2 - .002, w / 2 + .002, -.32
            c.quad((a, 0, z), (a, 0, 0), (a, h, 0), (a, h, z), 0)
            c.quad((e, 0, 0), (e, 0, z), (e, h, z), (e, h, 0), 0)
            c.quad((a, h, 0), (e, h, 0), (e, h, z), (a, h, z), 0)
            c.quad((a, 0, z), (e, 0, z), (e, 0, 0), (a, 0, 0), 0)
            q = c.merged()
            CP.append(q[0] + [x, -.002, 0])
            CI.append(q[8] + ck)
            CN.append(q[1])
            ck += len(q[0])
        x += (hi[0] - lo[0]) / 2 + 4
o = mesh('a', np.concatenate(P), np.concatenate(I), np.concatenate(N), np.full((k, 3), .6))
b = mesh('b', np.concatenate(CP), np.concatenate(CI), np.concatenate(CN), np.full((ck, 3), .6))
m = bpy.data.materials.new('m')
for q in (o, b):
    q.data.materials.append(m)
sc = bpy.context.scene
w = bpy.data.worlds.new('w')
sc.world = w
w.light_settings.distance = 1.1
me = o.data
me.color_attributes.new('bk', 'FLOAT_COLOR', 'POINT')
me.color_attributes.active_color = me.color_attributes['bk']
for q in bpy.context.view_layer.objects:
    q.select_set(False)
o.select_set(True)
bpy.context.view_layer.objects.active = o
sc.cycles.samples = 96
sc.render.bake.target = 'VERTEX_COLORS'
bpy.ops.object.bake(type='AO', target='VERTEX_COLORS', use_clear=True)
a = np.empty(k * 4, np.float32)
me.color_attributes['bk'].data.foreach_get('color', a)
a = a.reshape(-1, 4)[:, 0]
np.savez(f'{OUT}/ao.npz', **{n: a[s:s + c] for n, (s, c) in where.items()})
print('AO parts', len(where), 'vertices', k, 'mean', a.mean().round(3), {n: a[s:s + c].mean().round(2) for n, (s, c) in list(where.items())[:12]})
