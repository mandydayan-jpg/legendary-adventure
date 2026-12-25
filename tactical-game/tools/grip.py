"""Finds how a gloved hand holds a weapon. The wrist is searched around an anchor on the weapon, for every wrist the best bend of each finger is
looked up in a table of poses: as much touch as possible, no cutting in, the trigger finger at the trigger, all joints of the arm inside their limits.
usage: python grip.py <weapon> [R] [L] [seconds] [processes]. Results go to data/grips.json, lengths in metres, angles in degrees."""
import fcntl, json, math, os, sys, time
import numpy as np
from multiprocessing import Pool
from scipy.optimize import minimize
from scipy.spatial.transform import Rotation
import human as H
import ik
from grips import ANCHOR, RIM, SPEC
from rig import IX, NAMES, Arm, skin
from sdf import Field, weapon

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = f'{HERE}/../data/grips.json'
CACHE = f'{HERE}/.cache/out/fields'
# How far a joint bends beyond the relaxed hand. Together with the rest angles this stays inside the usual range of motion.
FINGER = ((-14, 14), (-24, 68), (-15, 88), (-20, 52))
THUMB = ((-25, 30), (-30, 30), (-25, 25), (-20, 45), (-25, 60))
# Leather and flesh give way by this much.
SOFT = .0012
DIGITS = dict(thumb='t', index='f2', middle='f3', ring='f4', little='f5')
UP, X = np.array([0, 1.0, 0]), np.array([1.0, 0, 0])


def frame(d, s):
    """Columns: hand axis, thumb side, palm."""
    d = H.unit(np.asarray(d, float))
    s = H.unit(np.asarray(s, float) - d * (np.asarray(s, float) @ d))
    return np.stack([d, s, np.cross(d, s)], 1)


def spin(R, v, deg):
    return H.rot(v, math.radians(deg)) @ R


class Hand:
    def __init__(self, arm):
        z = np.load(f'{HERE}/.cache/out/arm_glove.npz')
        self.a = arm
        self.v, self.f, self.w, self.n = z['v'], z['f'], z['w'], z['n']
        self.link = self.w.argmax(1)
        self.W = arm.head[IX['hand']]
        self.frame = np.stack([arm.d, arm.s, arm.n], 1)
        self.rel = (self.v - self.W) @ self.frame
        # Skin that can press on something: palm side of the hand and of every finger.
        self.palmar = np.zeros(len(self.v), bool)
        for i, n in enumerate(NAMES):
            k = self.link == i
            if n.startswith('f') and n != 'fore':
                p = H.unit(np.cross(arm.axis[i], H.unit(arm.tail[i] - arm.head[i])))
                self.palmar |= k & (self.n @ p > .25)
            elif n.startswith('palm') or n == 'hand':
                self.palmar |= k & (self.n @ arm.n > .35)
            elif n.startswith('t') and n != 'twist':
                self.palmar |= k & (self.n @ (arm.n - .4 * arm.s) > .2)
        along = self.rel[:, 0]
        self.palm = self.palmar & (self.link >= 3) & (self.link < 8) & (along > .012)
        self.solid = (self.link >= 3) & (along > -.005)
        self.arm = [np.linalg.norm(arm.head[1] - arm.head[0]), np.linalg.norm(arm.head[3] - arm.head[1])]

    def ids(self, digit):
        return np.nonzero(np.isin(self.link, [IX[f'{digit}{j}'] for j in (1, 2, 3)]))[0]

    def local(self, ang, ids):
        """Posed vertices relative to the wrist in the axes of the hand."""
        G = self.a.bones(self.a.fingers(ang), None)
        return (skin(self.v[ids], self.w[ids], G) - self.W) @ self.frame, G

    def world(self, R, t, ang, ids=slice(None)):
        return self.local(ang, ids)[0] @ R.T + t


class Digit:
    """All poses of one finger that are worth trying, as points in the axes of the hand."""

    def __init__(self, h, name, poses, cup, many, seed=3):
        self.name = name
        k = h.ids(name)
        rng = np.random.default_rng(seed)
        touch, rest = k[h.palmar[k]], k[~h.palmar[k]]
        k = np.concatenate([rng.choice(touch, min(many, len(touch)), False), rng.choice(rest, min(many // 2, len(rest)), False)])
        self.touch = h.palmar[k]
        end = IX[f'{name}3']
        self.pad = self.touch & (h.link[k] == end)
        self.poses = np.array(poses, float)
        self.P, self.dir, self.mid = [], [], []
        tip = H.unit(h.a.tail[end] - h.a.head[end])
        for q in poses:
            v, G = h.local(dict(cup=cup, **{name: tuple(q)}), k)
            self.P.append(v)
            self.dir.append((G[end][:3, :3] @ tip) @ h.frame)
            # Middle line of the finger, to keep thumb and fingers apart.
            c = [(G[IX[f'{name}{j}']] @ np.append(p, 1))[:3] for j in (2, 3) for p in (h.a.head[IX[f'{name}{j}']], (h.a.head[IX[f'{name}{j}']] + h.a.tail[IX[f'{name}{j}']]) / 2)] + [(G[end] @ np.append(h.a.tail[end], 1))[:3]]
            self.mid.append((np.array(c) - h.W) @ h.frame)
        self.P, self.dir, self.mid = (np.array(x) for x in (self.P, self.dir, self.mid))
        self.count = self.touch.sum()

    def cut(self, d):
        c = np.maximum(-d - SOFT, 0) * 1000
        return c.mean(1) * 1.3 + c.max(1) * .15

    def contact(self, d):
        return (np.exp(-(np.maximum(d, 0) / .0035) ** 2) * self.touch).sum(1) / self.count


def tables(h, cup, trigger):
    bend = [(0, b, m, e) for b in np.linspace(-15, 66, 10) for m in np.linspace(-10, 86, 11) for e in (m * .6 - 6, min(52, m * .6 + 10))]
    point = [(s, b, m, e) for s in (-9, 0, 9) for b in np.linspace(-24, 45, 9) for m in np.linspace(-12, 76, 9) for e in (m * .3 - 8, min(50, m * .6 + 4))]
    thumb = [(b, s, r, m, m * .8 + e) for b in (-22, -8, 6, 20) for s in (-28, -12, 4, 20) for r in (-15, 10) for m in (-12, 6, 24, 40) for e in (-8, 14)]
    out = {}
    for f in (2, 3, 4, 5):
        sd = {2: -2, 3: 0, 4: 2, 5: 5}[f]
        q = point if f == 2 and trigger else [(sd, *p[1:]) for p in bend]
        out[f'f{f}'] = Digit(h, f'f{f}', q, cup, 36)
    out['t'] = Digit(h, 't', thumb, cup, 36)
    return out


class Problem:
    """One hand on one weapon."""

    def __init__(self, name, side, arm=None):
        s = SPEC[name]
        self.q, self.side = s[side], side
        self.h = Hand(arm or Arm())
        self.F = self.field(name, s)
        # Hollows where no finger goes in, for example the windows of a handguard.
        for kind, *a in self.q.get('solid', ()):
            getattr(self.F, kind)(*a)
        if 'over' in self.q:
            # This hand lies on top of the other one.
            z = np.load(f"{HERE}/.cache/out/hand_{self.q['over']}.npz")
            o = Field(z['v'], z['f'], *self.q['box'])
            self.F.d = np.minimum(self.F.d, o.d)
        self.cup = self.q.get('cup', 8)
        self.trigger = 'trigger' in self.q
        self.R0 = frame(self.q['axis'], self.q['thumb'])
        d, sd, n = self.q['touch']
        # The touching point on the hand: the skin closest to the given place in the axes of the hand.
        k = np.argmin(((self.h.rel - np.array([d, sd, n])) ** 2).sum(1))
        self.touch = self.h.rel[k]
        self.anchor = np.array(self.q['anchor'], float)
        self.palm = np.nonzero(self.h.palm)[0][::3]
        self.back = np.nonzero(self.h.solid & np.isin(self.h.link, range(3, 9)) & ~self.h.palm)[0][::6]
        self.shoulders = [np.array(x, float) for x in self.q['shoulders']]
        # A steering wheel leans, and its hands are carried round by it.
        self.body = H.rot(X, math.radians(-self.q.get('lean', 0)))
        self.turns = self.q.get('turns')
        self.lengths = self.h.arm
        self.table = None

    def field(self, name, s):
        """Distance to what the hand holds. handles.py puts a door in its place."""
        return Field(*weapon(s['parts'], self.side == 'R'), *self.q['box'], cache=f"{CACHE}/{name}_{self.side}.npz")

    def start(self, p):
        """p: turns about hand axis, thumb side and palm in degrees, shift in millimetres."""
        R = self.R0 @ Rotation.from_rotvec(np.radians(p[:3])).as_matrix()
        return R, self.anchor + p[3:] * .001 - R @ self.touch

    def pivot(self, R, t, deg):
        """The hand turned about the tube of the rim. The rim is round there, so its touch stays the same."""
        a = math.radians(ANCHOR)
        c = np.array([math.cos(a), math.sin(a), 0]) * RIM
        Q = H.rot(np.array([-math.sin(a), math.cos(a), 0]), math.radians(deg))
        return Q @ R, c + Q @ (t - c)

    def driver(self, R, t, turn, pivot):
        """Arm with the wheel turned, degrees against the clock. The other arm is the mirror image with the wheel turned the other way."""
        R, t = self.pivot(R, t, pivot)
        Q = self.body @ H.rot(np.array([0, 0, 1.0]), math.radians(turn))
        return ik.aimed(self.shoulders[0], Q @ t, Q @ R, *self.lengths, True, self.q['pole'], self.q['bend'])

    def arms(self, R, t):
        if self.turns:
            worst = lambda x: min(x['strain'], 5) * .10 + ik.over(x['angles']) * .06 + x['miss'] * 8
            return [min((self.driver(R, t, g, p) for p in ((0,) if g == 0 else (-8, 8, 24))), key=worst) for g in self.turns]
        return [ik.solve(s, t, R, *self.lengths, True, self.q.get('elbow', 20), ik.SWING[self.side]) for s in self.shoulders]

    def digit(self, T, R, t, over=None):
        """Score of every pose of one finger."""
        d = self.F(T.P @ R.T + t)
        s = T.contact(d) - T.cut(d)
        if T.name == 'f2' and self.trigger:
            s = s * .25 - T.cut(d) * .75
            x = ((T.P * T.pad[None, :, None]).sum(1) / T.pad.sum()) @ R.T + t
            off = np.linalg.norm(x - self.q['trigger'], axis=1) * 1000
            s = s - np.minimum(off / 5, 30) * .12 + .15 * (T.dir @ R.T @ H.unit(np.array([.75, -.05, -.6])))
        elif T.name == 't':
            s = s + .45 * (T.dir @ R.T @ H.unit(np.array(self.q['thumb_to'], float)))
            if 'thumb_at' in self.q:
                x = ((T.P * T.pad[None, :, None]).sum(1) / T.pad.sum()) @ R.T + t
                s = s - np.minimum(np.linalg.norm(x - self.q['thumb_at'], axis=1) * 1000 / 10, 8) * .22
            if over is not None:
                # Thumb and fingers must not run through each other.
                g = np.linalg.norm(T.mid[:, 1:, None] - over[None, None], axis=3).min((1, 2))
                s = s - np.maximum(.0165 - g, 0) * 1000 * .12
        else:
            s = s + self.q.get('wrap', .25) * np.minimum(1, (T.poses[:, 1] + T.poses[:, 2]) / 100)
        return s

    def hand(self, R, t):
        """Best fingers for one wrist."""
        h = self.h
        v = h.world(R, t, dict(cup=self.cup), self.palm)
        d = self.F(v)
        cut = np.maximum(-d - SOFT, 0) * 1000
        db = self.F(h.world(R, t, dict(cup=self.cup), self.back))
        cb = np.maximum(-db - SOFT, 0) * 1000
        s = 1.7 * np.exp(-(np.maximum(d, 0) / .004) ** 2).mean() - cut.mean() * 1.3 - cut.max() * .10 - cb.mean() * 2 - cb.max() * .12
        ang, over = dict(cup=self.cup), []
        fs = ('f2', 'f3', 'f4', 'f5')
        X = {f: self.digit(self.table[f], R, t) for f in fs}
        wrap = [f for f in fs if not (f == 'f2' and self.trigger)]
        mean = np.mean([self.table[f].poses[X[f].argmax()] for f in wrap], 0)
        for f in fs:
            T = self.table[f]
            x = X[f]
            if f in wrap:
                # Neighbouring fingers bend alike.
                x = x - np.minimum(.10 * ((T.poses[:, 1] - mean[1]) / 18) ** 2 + .07 * ((T.poses[:, 2] - mean[2]) / 24) ** 2, .8)
            k = int(x.argmax())
            s += x[k] * (1.4 if f == 'f2' and self.trigger else .8)
            ang[f] = tuple(T.poses[k])
            over.append(T.mid[k])
        T = self.table['t']
        x = self.digit(T, R, t, np.concatenate(over[1 if self.trigger else 0:]))
        k = int(x.argmax())
        ang['t'] = tuple(T.poses[k])
        return s + x[k] * .8, ang

    def score(self, p, floor=-99):
        R, t = self.start(p)
        s, a = self.hand(R, t)
        w = np.array(self.q.get('stiff', (12, 9, 12, 7, 7, 7)))
        s -= .12 * ((p / w) ** 2).sum()
        if s > floor - .1:
            s -= sum(min(x['strain'], 5) * .10 + ik.over(x['angles']) * .06 + x['miss'] * 8 for x in self.arms(R, t))
        return s, a

    def search(self, seconds, seed):
        self.table = tables(self.h, self.cup, self.trigger)
        rng = np.random.default_rng(seed)
        spread = np.array(self.q.get('spread', (12, 9, 12, 7, 7, 7)), float)
        best, n, t0 = (-99, np.zeros(6), None), 0, time.time()
        pool = []
        while True:
            u = (time.time() - t0) / seconds
            if u >= 1:
                break
            if u < .35 or len(pool) < 6:
                p = rng.normal(size=6) * spread
            else:
                # Around one of the best so far, with ever smaller steps.
                p = pool[rng.integers(min(6 if u < .7 else 1, len(pool)))][1] + rng.normal(size=6) * spread * (.35 if u < .55 else .18 if u < .8 else .07)
            s, a = self.score(p, best[0])
            n += 1
            if s > best[0]:
                best = (s, p, a)
            if len(pool) < 6 or s > pool[-1][0]:
                pool = sorted(pool + [(s, p, a)], key=lambda x: -x[0])[:6]
        return best, n

    def refine(self, best, seconds, seed):
        """Small steps of the wrist with finer tables around the poses found so far."""
        rng = np.random.default_rng(seed + 100)
        spread = np.array(self.q.get('spread', (12, 9, 12, 7, 7, 7)), float)
        wrap = [f for f in ('f2', 'f3', 'f4', 'f5') if not (f == 'f2' and self.trigger)]
        n = 0
        for k, part in ((.16, .5), (.06, .5)):
            s, p, ang = best
            for f in ('f2', 'f3', 'f4', 'f5', 't'):
                a = np.array(ang[f])
                if f == 't':
                    q = [a + (b, sd, r, m, e) for b in (-8, 0, 8) for sd in (-8, 0, 8) for r in (-8, 0, 8) for m in (-9, 0, 9) for e in (-9, 0, 9)]
                else:
                    q = [a + (sd, b, m, e) for sd in (-5, 0, 5) for b in (-10, -5, 0, 5, 10) for m in (-14, -7, 0, 7, 14) for e in (-8, 0, 8)]
                    if f in wrap:
                        # Also what the neighbours do, in case this finger got stuck half way.
                        o = np.mean([ang[x] for x in wrap if x != f], 0)
                        q += [np.array([a[0] + sd, o[1] + b, o[2] + m, .62 * (o[2] + m) + e]) for sd in (-5, 0, 5) for b in (-15, -5, 5, 15) for m in (-15, -5, 5, 15) for e in (-8, 6)]
                lim = np.array(THUMB if f == 't' else FINGER)
                self.table[f] = Digit(self.h, f, np.unique(np.clip(np.array(q), lim[:, 0], lim[:, 1]).round(1), axis=0), self.cup, 60)
            s, ang = self.score(p)
            best = (s, p, ang)
            t0 = time.time()
            while time.time() - t0 < seconds * part:
                q = best[1] + rng.normal(size=6) * spread * k
                s, a = self.score(q, best[0])
                n += 1
                if s > best[0]:
                    best = (s, q, a)
        return best, n

    def polish(self, p, ang):
        """Every finger once more with all of its skin and free angles."""
        R, t = self.start(p)
        h = self.h
        wrap = [f for f in ('f2', 'f3', 'f4', 'f5') if not (f == 'f2' and self.trigger)]
        for f in ('f3', 'f4', 'f5', 'f2', 't'):
            ids = h.ids(f)
            touch = h.palmar[ids]
            lim = THUMB if f == 't' else FINGER
            pad = touch & (h.link[ids] == IX[f'{f}3'])
            others = [Digit(h, o, [ang[o]], self.cup, 8).mid[0] for o in ('f3', 'f4')] if f == 't' else []
            end = IX[f'{f}3']
            tip = H.unit(h.a.tail[end] - h.a.head[end])

            def cost(q, f=f, ids=ids, touch=touch, lim=lim, pad=pad, others=others, tip=tip, end=end):
                v, G = h.local(dict(cup=self.cup, **{f: tuple(q)}), ids)
                w = v @ R.T + t
                d = self.F(w)
                c = np.maximum(-d - SOFT * .7, 0) * 1000
                e = c.mean() * 3 + c.max() * .35 + sum(max(a - x, 0, x - b) ** 2 for x, (a, b) in zip(q, lim)) * .02
                near = np.exp(-(np.maximum(d[touch], 0) / .003) ** 2).mean()
                if f == 'f2' and self.trigger:
                    e += (np.linalg.norm(w[pad].mean(0) - self.q['trigger']) * 1000 / 4) ** 2 * .12 - near * .1 + (q[0] / 14) ** 2 * .1
                elif f == 't':
                    u = ((G[end][:3, :3] @ tip) @ h.frame) @ R.T
                    e -= near * 1.2 + .45 * (u @ H.unit(np.array(self.q['thumb_to'], float)))
                    if 'thumb_at' in self.q:
                        e += min(np.linalg.norm(w[pad].mean(0) - self.q['thumb_at']) * 1000 / 10, 8) * .15
                    m = np.array([(G[IX[k]] @ np.append(x, 1))[:3] for k, x in (('t2', h.a.tail[IX['t2']]), ('t3', (h.a.head[end] + h.a.tail[end]) / 2), ('t3', h.a.tail[end]))])
                    m = (m - h.W) @ h.frame
                    e += np.maximum(.0175 - np.linalg.norm(m[:, None] - np.concatenate(others)[None], axis=2), 0).max() * 1000 * .25
                    e += sum((x / y) ** 2 for x, y in zip(q, (30, 28, 22, 45, 55))) * .05
                else:
                    e -= near * 1.5 + .12 * min(1, (q[1] + q[2]) / 85)
                    m = np.mean([ang[o] for o in wrap if o != f], 0)
                    e += .10 * ((q[1] - m[1]) / 18) ** 2 + .07 * ((q[2] - m[2]) / 24) ** 2
                    e += ((q[3] - .62 * q[2]) / 30) ** 2 * .08 + ((q[0] - {'f2': -2, 'f3': 0, 'f4': 2, 'f5': 5}[f]) / 10) ** 2 * .06
                return e
            r = min((minimize(cost, np.array(ang[f], float) + j, method='Nelder-Mead', options=dict(maxiter=260, xatol=.2, fatol=.002)) for j in (0, 4)), key=lambda r: r.fun)
            ang[f] = tuple(float(np.clip(x, a, b)) for x, (a, b) in zip(r.x, lim))
        return R, t, ang

    def report(self, R, t, ang):
        h = self.h
        v = h.world(R, t, ang)
        d = self.F(v)
        out = {}
        for n in ('palm', *DIGITS):
            k = h.palm.copy()
            if n != 'palm':
                k[:] = False
                i = h.ids(DIGITS[n])
                k[i] = h.palmar[i]
            out[n] = dict(gap_mm=round(float(d[k].min() * 1000), 1), touching=int((np.abs(d[k]) < .0025).sum()))
        s = h.solid
        out['deepest_mm'] = round(float(-d[s].min() * 1000), 1)
        out['deeper_than_2mm'] = int((d[s] < -.002).sum())
        out['points'] = int(s.sum())
        if self.trigger:
            i = h.ids('f2')
            pad = i[h.palmar[i] & (h.link[i] == IX['f23'])]
            out['trigger_mm'] = round(float(np.linalg.norm(v[pad].mean(0) - self.q['trigger']) * 1000), 1)
        return out, v, d


def closed(v, f):
    """The hand as a solid in triangles: the opening at the wrist gets a lid."""
    t = np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]) if f.shape[1] == 4 else f
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    have = set(map(tuple, e.tolist()))
    rim = np.array([(b, a) for a, b in have if (b, a) not in have])
    return np.concatenate([v, [v[rim.ravel()].mean(0)]]), np.concatenate([t, np.column_stack([rim, np.full(len(rim), len(v))])])


def _job(a):
    name, side, sec, seed = a
    P = Problem(name, side)
    b, n = P.search(sec * .62, seed)
    b, m = P.refine(b, sec * .38, seed)
    return b, n + m


def record(P, R, t, ang, info):
    """Final values in real space. The right hand was solved on a mirrored weapon and is turned back here."""
    m = np.diag([-1.0, 1, 1]) if P.side == 'R' else np.eye(3)
    q = lambda M: [round(float(x), 5) for x in Rotation.from_matrix(m @ M @ m).as_quat()]
    turns = P.h.a.fingers(ang)
    return dict(wrist=[round(float(x), 5) for x in m @ t], hand=q(R @ P.h.frame.T), bones={k: q(M) for k, M in turns.items()},
                angles={k: ([round(float(x), 1) for x in v] if isinstance(v, tuple) else v) for k, v in ang.items()}, check=info)


def solve(name, side, sec=22, procs=4):
    with Pool(procs) as p:
        rs = p.map(_job, [(name, side, sec, s) for s in range(procs)])
    P = Problem(name, side)
    b = max(rs, key=lambda r: r[0][0])[0]
    R, t, ang = P.polish(b[1], dict(b[2]))
    info, v, d = P.report(R, t, ang)
    info['joints'] = {k: {j: round(x) for j, x in a['angles'].items()} | dict(swivel=round(a['swivel']), over=round(ik.over(a['angles']), 1), out_of_reach_mm=round(a['miss'] * 1000)) for k, a in zip([f'turn{g}' for g in P.turns] if P.turns else ('aim', 'hip'), P.arms(R, t))}
    info['tried'] = sum(r[1] for r in rs)
    info['score'] = [round(r[0][0], 3) for r in rs]
    info['shift'] = np.round(b[1], 1).tolist()
    return P, R, t, ang, info, v, d


if __name__ == '__main__':
    import pickle
    name = sys.argv[1]
    both = SPEC[name].get('mirror')
    sides = ['L'] if both else [a for a in sys.argv[2:] if a in 'RL'] or ['R', 'L']
    nums = [float(a) for a in sys.argv[2:] if a not in 'RL'] + [22, 4]
    sec, procs = nums[0], int(nums[1] if len(nums) > 3 else 4)
    for side in sides:
        P, R, t, ang, info, v, d = solve(name, side, sec, procs)
        print(name, side, json.dumps(info))
        print('   ', {k: ([round(x) for x in a] if isinstance(a, tuple) else a) for k, a in ang.items()})
        pickle.dump(dict(R=R, t=t, a=ang, v=v, d=d), open(f'{HERE}/.cache/out/grip_{name}_{side}.pkl', 'wb'))
        w, f = closed(v * ([-1, 1, 1] if side == 'R' else [1, 1, 1]), P.h.f[:, ::-1] if side == 'R' else P.h.f)
        np.savez(f'{HERE}/.cache/out/hand_{name}_{side}.npz', v=w, f=f)
        with open(f'{HERE}/.cache/out/grips.lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            data = json.load(open(OUT)) if os.path.exists(OUT) else {}
            data.setdefault(name, {})[side] = record(P, R, t, ang, info)
            if both:
                P.side = 'R'
                data[name]['R'] = record(P, R, t, ang, info)
            json.dump(data, open(OUT, 'w'), indent=1)
