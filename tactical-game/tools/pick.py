"""What the driver sees: python pick.py yaw,pitch[:yaw,pitch:steps] ... -> material and place of the first surface on every line of sight.
Degrees to the left and up as in the lab page. eye=x,y,z before the angles moves the eye. @yaw,pitch,fov,width,height: from here on places are pixels of a picture
taken with drive=yaw,pitch&fov=fov. Needs cars.py pickup and cockpit.py pickup."""
import json
import math
import os
import sys
import numpy as np
import bpy  # noqa: F401  brings mathutils
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from carkit import MATS
from cabinkit import CMATS

D = os.path.dirname(os.path.abspath(__file__)) + '/.cache/out/cars/'
a, b, info = np.load(D + 'pickup_raw.npz'), np.load(D + 'pickup_in_raw.npz'), json.load(open(D + 'pickup_in.json'))
V, F, S, N, o = [], [], [], [], 0
c, s = math.cos(math.radians(-info['lean'])), math.sin(math.radians(-info['lean']))
H = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
for z, k, names, tag in ((a, 'body', MATS, 'outer'), (a, 'door', MATS, 'outer door'), (b, 'body', CMATS, 'in'), (b, 'door', CMATS, 'in door'), (b, 'sw', CMATS, 'wheel'), (b, 'lever', CMATS, 'lever')):
    p, t, m = z[f'{k}0_p'], z[f'{k}0_t'], z[f'{k}0_m']
    if k == 'sw':
        p = p @ H.T + info['hub']
    V.append(p)
    F.append(t + o)
    o += len(p)
    S.extend(f'{tag}/{names[i]}' for i in m[t[:, 0]])
V, F = np.concatenate(V), np.concatenate(F)
fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
tree = BVHTree.FromPolygons(V.tolist(), F.tolist())
eye = np.array(info['eye'])
view = None


def ray(p):
    if view is None:
        y, x = map(math.radians, p)
        return np.array([-math.sin(y) * math.cos(x), math.cos(y) * math.cos(x), math.sin(x)])
    yaw, pitch, fov, w, h = view
    f = h / 2 / math.tan(math.radians(fov) / 2)
    r, u, a = (p[0] - w / 2) / f, (h / 2 - p[1]) / f, math.radians(pitch)
    y, z = math.cos(a) - u * math.sin(a), math.sin(a) + u * math.cos(a)
    a = math.radians(yaw)
    d = np.array([r * math.cos(a) - y * math.sin(a), r * math.sin(a) + y * math.cos(a), z])
    return d / np.linalg.norm(d)


for w in sys.argv[1:]:
    if w.startswith('eye='):
        eye = np.array([float(v) for v in w[4:].split(',')])
        continue
    if w.startswith('@'):
        view = [float(v) for v in w[1:].split(',')]
        continue
    q = w.split(':')
    p = [np.array([float(v) for v in x.split(',')]) for x in q[:2]]
    last = None
    print(w)
    for t in np.linspace(0, 1, int(q[2])) if len(q) > 2 else [0]:
        y, x = p[0] + (p[-1] - p[0]) * t if len(p) > 1 else p[0]
        d = ray((y, x))
        h = tree.ray_cast(Vector(eye), Vector(d), 8)
        name = 'outside' if h[2] is None else S[h[2]] + (' (from behind)' if fn[h[2]] @ d > 0 else '')
        if name != last:
            print('  %7.2f %7.2f  %-34s %s' % (y, x, name, '' if h[2] is None else '(%.3f %.3f %.3f)' % tuple(h[0])))
        last = name
