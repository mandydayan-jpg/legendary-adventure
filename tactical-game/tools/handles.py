"""Hands on the two handles of a car door: the bar outside and the small lever in the lining. The fingers go over the handle and hook behind it, the thumb
lies on its front. Both are for the closed door in the axes of the vehicle (x right, y up, z back, metres). The door carries the hand along when it swings.
usage: python handles.py [OUTER] [INNER] [write]. Writes src/client/render/holds.ts."""
import json, math, os, sys
from multiprocessing import Pool
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.ndimage import map_coordinates
from scipy.optimize import minimize
from scipy.spatial import cKDTree
import human as H
import ik
import grip
from grip import FINGER, HERE, IX, SOFT, THUMB, Problem, record
from sdf import Field, _winding, samples

RAW = f'{HERE}/.cache/out/cars'
OUT = f'{HERE}/../src/client/render/holds.ts'
# The hinge of the driver's door and how far it opens, see meta.door of the packs.
HINGE, OPEN = (-.858, -.83), 64
# give: a finger end may sink so far into the sheet or the lining behind a handle. The gap is narrower than a glove, and nobody sees that place.


def on_door(p, deg):
    """Point of the world around a door that is open by deg degrees, in the axes of the closed door."""
    a = math.radians(deg)
    x, z = p[0] - HINGE[0], p[2] - HINGE[1]
    return (HINGE[0] + x * math.cos(a) + z * math.sin(a), p[1], HINGE[1] - x * math.sin(a) + z * math.cos(a))


HOLDS = {
    # From below, as the bar is at the height of the hips: palm up, the ends of the fingers behind the bar, the thumb on its front.
    # Shoulder of someone who stands behind the door and leans towards it, with the door shut and a little open.
    'OUTER': dict(file='pickup_raw', piece=((-.945, .930, -.16), (-.905, .985, .08)), box=((-1.03, .86, -.14), (-.87, 1.01, .07)), up=1,
                  anchor=(-.9145, .953, -.040), touch=(.128, .004, .010), axis=(.80, -.56, -.20), thumb=(-.17, .11, -.98), thumb_to=(.45, .30, .60), thumb_at=(-.941, .957, -.085),
                  shoulders=[(-1.40, 1.34, .10), on_door((-1.44, 1.36, .12), 24)], elbow=10, cup=4, give=.010, start=((36, 50, 32), (48, 52, 26), (25, 62, 40))),
    # From above over the lever, by a driver who leaves his seat for a moment to reach the door.
    'INNER': dict(file='pickup_in_raw', piece=((-.850, 1.00, -.53), (-.815, 1.05, -.41)), box=((-.88, .90, -.58), (-.66, 1.11, -.36)), up=-1,
                  anchor=(-.8465, 1.0205, -.468), touch=(.140, .004, .010), axis=(-.97, .10, -.20), thumb=(-.20, .0, -.98), thumb_to=(-.62, -.45, .55), thumb_at=(-.818, 1.018, -.512),
                  shoulders=[on_door((-.70, 1.23, -.10), 60), on_door((-.60, 1.32, 0), 22)], elbow=25, cup=4, give=.005, start=((20, 48, 28), (32, 46, 22), (8, 58, 36))),
}
for k, q in HOLDS.items():
    grip.SPEC[k] = dict(parts=[], L=q)


def door(q):
    """The handle as a closed solid, and everything around it."""
    a = np.load(f"{RAW}/{q['file']}.npz")
    v, f = a['door0_p'][:, [0, 2, 1]].astype(float) * [1, 1, -1], a['door0_t'].astype(int)
    _, w = np.unique(np.round(v / 3e-4).astype(np.int64), axis=0, return_inverse=True)
    t = w.ravel()[f]
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    n = int(t.max()) + 1
    c = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)), False)[1][t[:, 0]]
    lo, hi = map(np.array, q['piece'])
    bar = [k for k in np.unique(c) if (v[f[c == k]] > lo).all() and (v[f[c == k]] < hi).all() and (c == k).sum() > 100]
    assert len(bar) == 1, bar
    return v, f[c == bar[0]], f[c != bar[0]]


class Handle(Problem):
    def field(self, name, s):
        q = self.q
        F = Field(np.zeros((0, 3)), np.zeros((0, 3), int), *q['box'], h=.0015)
        kept = f'{grip.CACHE}/door_{name}.npz'
        key = json.dumps([q['box'], q['piece'], q['give'], F.h, os.path.getsize(f"{RAW}/{q['file']}.npz")])
        if os.path.exists(kept):
            z = np.load(kept)
            if str(z['key']) == key:
                F.d, self.bar = z['d'], z['bar']
                return F
        v, bar, rest = door(q)
        F = Field(v, bar, *q['box'], h=.0015)
        # Sheet metal and lining have no inside. What lies behind them is counted across the door alone.
        lo, n, h = F.lo, np.array(F.d.shape), F.h
        side = _winding(v, rest, lo, n, h, 0)
        outside = side == 0 if name == 'OUTER' else side < 0
        near = ((v[rest].max(1) > lo - .02) & (v[rest].min(1) < np.asarray(q['box'][1]) + .02)).all(1)
        g = np.stack(np.meshgrid(*[lo[i] + np.arange(n[i]) * h for i in range(3)], indexing='ij'), -1)
        d, _ = cKDTree(samples(v, rest[near], .001)).query(g.reshape(-1, 3), workers=4, distance_upper_bound=F.FAR)
        d = np.where(outside, 1, -1) * np.minimum(d, F.FAR).reshape(n)
        self.bar = F.d.copy()
        F.d = np.minimum(F.d, d + q['give']).astype(np.float32)
        np.savez(kept, d=F.d, bar=self.bar, key=key)
        return F

    def near(self, p):
        """Distance to the handle alone."""
        q = (np.asarray(p, float) - self.F.lo) / self.F.h
        return map_coordinates(self.bar, q.T, order=1, mode='constant', cval=Field.FAR)


FINGERS = ('f2', 'f3', 'f4', 'f5')


class Hook:
    """Everything that is counted for one hold. x: turns and shift of the wrist, bend of all fingers, extra bend of each finger, thumb."""

    def __init__(self, P):
        h = P.h
        self.P, self.home, self.hard = P, np.zeros(3), 1.0
        rng = np.random.default_rng(4)
        some = lambda k, n: k if len(k) <= n else rng.choice(k, n, False)
        self.part = {}
        for f in (*FINGERS, 't'):
            k = h.ids(f)
            end, mid = h.link[k] == IX[f'{f}3'], h.link[k] == IX[f'{f}2']
            pads = [some(k[e & h.palmar[k]], 40) for e in (end, mid)]
            self.part[f] = (np.concatenate([*pads, some(k, 90)]), len(pads[0]), len(pads[1]))
        self.hand = some(np.nonzero(h.solid & (h.link >= 3) & (h.link < 8))[0], 160)

    def angles(self, x):
        bend, extra = x[6:9], x[9:13]
        a = {f: (sd, bend[0] + e * .5, bend[1] + e, bend[2] + e * .3) for f, e, sd in zip(FINGERS, extra, (-2, 0, 2, 5))}
        return dict(cup=self.P.cup, t=tuple(x[13:18]), **a)

    def cost(self, x, full=False):
        P, h = self.P, self.P.h
        R, t = P.start(x[:6])
        ang = self.angles(x)
        out = lambda q, lim: sum(max(lo - v, 0, v - hi) ** 2 for v, (lo, hi) in zip(q, lim))
        c, say = 0.0, {}
        for f in (*FINGERS, 't'):
            ids, a, b = self.part[f]
            lim = THUMB if f == 't' else FINGER
            c += out(ang[f], lim) * .05
            v, G = h.local({'cup': P.cup, f: ang[f]}, ids)
            w = v @ R.T + t
            d, bar = P.F(w), P.near(w)
            cut = np.maximum(-d - SOFT, 0) * 1000
            c += (cut.mean() * 2.2 + cut.max() * .45) * self.hard
            end = IX[f'{f}3']
            tip = ((G[end] @ np.append(h.a.tail[end], 1))[:3] - h.W) @ h.frame @ R.T + t
            if f == 't':
                c += (np.linalg.norm(w[:a].mean(0) - P.q['thumb_at']) * 1000 / 12) ** 2 * .10 + abs(np.sort(bar[:a])[:6].mean()) * 1000 * .06
                c += sum((v / l) ** 2 for v, l in zip(ang[f], (30, 28, 22, 45, 55))) * .08
                continue
            # The end of the finger lies against the back of the handle, the part before it on its edge.
            pad, mid = np.sort(bar[:a])[:8].mean() * 1000, np.sort(bar[a:a + b])[:8].mean() * 1000
            c += abs(pad) * .16 + abs(mid) * .10
            # The anchor is the place for the ends of the fingers.
            off = (tip - P.anchor)[:2] * 1000
            c += abs(off[0]) * .09 + abs(off[1]) * .06
            say[f] = [round(float(q), 1) for q in (pad, mid, *off)]
        w = h.world(R, t, dict(cup=P.cup), self.hand)
        cut = np.maximum(-P.F(w) - SOFT, 0) * 1000
        c += (cut.mean() * 3 + cut.max() * .4) * self.hard
        c += sum((v / l) ** 2 for v, l in zip(x[:3], (16, 16, 16))) * .10 + sum(((v - o) / 16) ** 2 for v, o in zip(x[3:6], self.home)) * .05
        c += sum((e / 14) ** 2 for e in x[9:13]) * .10 + ((x[8] - .5 * x[7]) / 20) ** 2 * .10
        c += sum(min(a['strain'], 5) * .5 + ik.over(a['angles']) * .10 + a['miss'] * 6 for a in P.arms(R, t))
        return (c, say) if full else c


def _job(a):
    name, bend = a
    k = Hook(Handle(name, 'L'))
    x = np.array([0, 0, 0, 0, 0, 0, *bend, 0, 0, 0, 0, -5, 0, 0, 15, 10], float)
    # Begin with the end of the middle finger where it belongs.
    R, t = k.P.start(x[:6])
    h, end = k.P.h, IX['f33']
    _, G = h.local(k.angles(x), k.part['f3'][0])
    tip = ((G[end] @ np.append(h.a.tail[end], 1))[:3] - h.W) @ h.frame @ R.T + t
    x[3:6] = (k.P.anchor - tip) * 1000
    k.home = x[3:6].copy()
    step = np.array([8, 8, 8, 8, 8, 8, 14, 14, 10, 8, 8, 8, 8, 10, 10, 8, 14, 14], float)
    # The fingers find their place behind the handle first, as if they could go through it, and then get solid.
    for q, k.hard in ((1, .04), (.6, .2), (.4, 1), (.2, 1)):
        first = np.vstack([x, x + np.diag(step * q)])
        r = minimize(k.cost, x, method='Nelder-Mead', options=dict(initial_simplex=first, maxfev=1300, xatol=.05, fatol=1e-4, adaptive=True))
        x = r.x
    return float(r.fun), x


def solve(name):
    with Pool(3) as p:
        rs = sorted(p.map(_job, [(name, b) for b in HOLDS[name]['start']]), key=lambda r: r[0])
    P = Handle(name, 'L')
    k = Hook(P)
    x = rs[0][1]
    _, say = k.cost(x, True)
    R, t = P.start(x[:6])
    ang = {f: tuple(float(np.clip(v, lo, hi)) for v, (lo, hi) in zip(a, THUMB if f == 't' else FINGER)) if f != 'cup' else a for f, a in k.angles(x).items()}
    info, v, d = P.report(R, t, ang)
    info['pad_edge_offset'] = say
    info['joints'] = [{j: round(x) for j, x in a['angles'].items()} | dict(swivel=round(a['swivel']), over=round(ik.over(a['angles']), 1), out_of_reach_mm=round(a['miss'] * 1000)) for a in P.arms(R, t)]
    info['cost'] = [round(r[0], 2) for r in rs]
    info['shift'] = np.round(x[:6], 1).tolist()
    return P, R, t, ang, info, v


def write():
    """The game reads the holds as constants: wrist in metres, turns as quaternions, finger joints about their own heads."""
    num = lambda q: '[' + ', '.join(f'{x:g}' for x in q) + ']'
    out = ['/** Left hand on the two handles of the driver\'s door while it is closed, in the axes of the vehicle. Worked out by tools/handles.py. */', 'export const HOLDS = {']
    for name in HOLDS:
        r = pickle.load(open(f'{HERE}/.cache/out/grip_{name}.pkl', 'rb'))['rec']
        out += [f'  {name}: {{', f"    wrist: {num(r['wrist'])},", f"    hand: {num(r['hand'])},", '    bones: {']
        out += [f'      {k}: {num(q)},' for k, q in r['bones'].items()] + ['    },', '  },']
    open(OUT, 'w', encoding='utf8').write('\n'.join([*out, '};', '']))


if __name__ == '__main__':
    import pickle, time
    for name in [a for a in sys.argv[1:] if a in HOLDS] or ([] if 'write' in sys.argv else list(HOLDS)):
        t0 = time.time()
        P, R, t, ang, info, v = solve(name)
        print(name, f'{time.time() - t0:.0f} s', json.dumps(info))
        print('   ', {k: ([round(x) for x in a] if isinstance(a, tuple) else a) for k, a in ang.items()})
        print('    wrist', np.round(t, 4).tolist(), 'fingers', np.round(R[:, 0], 3).tolist(), 'thumb', np.round(R[:, 1], 3).tolist(), 'palm', np.round(R[:, 2], 3).tolist())
        pickle.dump(dict(R=R, t=t, a=ang, v=v, rec=record(P, R, t, ang, info)), open(f'{HERE}/.cache/out/grip_{name}.pkl', 'wb'))
    write()
