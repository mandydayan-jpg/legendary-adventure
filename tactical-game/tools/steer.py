"""Works out how the arms of the driver go along with the steering wheel, after grip.py WHEEL and cockpit.py pickup.
The hands stay on their anchors. The elbow points to a fixed pole target and never gets straighter than BEND in grips.py. Free is only the turn of the hand
about the tube of the rim. For every angle of the wheel all of them are looked at: joints inside their limits, no part of hand or sleeve in the dashboard, the
door or the wheel. The cheapest smooth way through all angles goes to data/steering.json (left hand, degrees, + = wheel to the left), together with what was
measured on it. The right hand does the same in a mirror. usage: python steer.py [farthest angle of the wheel]"""
import json
import math
import os
import pickle
import sys
import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
import ik
from grip import Problem
from grips import BEND, POLE, SHOULDER, UPPER
from sdf import samples

HERE = os.path.dirname(os.path.abspath(__file__))
FAR = float(sys.argv[1]) if len(sys.argv) > 1 else 60
TURN = np.linspace(-FAR, FAR, 13)
PIVOT = np.arange(-28, 33, 2.0)
# Half thickness of glove and sleeve, metres, at distances from the wrist along the arm. Measured on the finished sleeve, widest place of every ring.
CLOTH = np.array([(.010, .0328), (.061, .0355), (.112, .0415), (.163, .0480), (.215, .0510), (.266, .0540), (.317, .0560), (.368, .0590), (.419, .0610), (.470, .0650), (.521, .0750)])
info = json.load(open(f'{HERE}/.cache/out/cars/pickup_in.json'))
HUB, EYE = np.array(info['hub']), np.array(info['eye'])
game = lambda p: p[:, [0, 2, 1]] * [1, 1, -1]


class Space:
    """Distance to a cloud of points, looked up between the corners of a grid."""

    def __init__(self, points, lo, hi, h):
        self.lo, self.h = np.array(lo, float), h
        n = np.ceil((np.array(hi) - lo) / h).astype(int) + 1
        g = np.stack(np.meshgrid(*[lo[i] + np.arange(n[i]) * h for i in range(3)], indexing='ij'), -1)
        self.d = cKDTree(points).query(g.reshape(-1, 3), distance_upper_bound=.2, workers=4)[0].reshape(n).clip(0, .2)

    def __call__(self, p):
        return map_coordinates(self.d, (p.reshape(-1, 3) - self.lo).T / self.h, order=1, mode='nearest').reshape(p.shape[:-1])


def cabin():
    """Everything fixed around the wheel as points, from the middle of the wheel in the axes of the car (x right, y up, z back)."""
    z = np.load(f'{HERE}/.cache/out/cars/pickup_in_raw.npz')
    P = []
    for k in ('body', 'door', 'lever'):
        v, f = z[f'{k}0_p'].astype(float), z[f'{k}0_t'].reshape(-1, 3).astype(int)
        v = game(v - HUB)
        c = v[f].mean(1)
        f = f[(np.abs(c[:, 0]) < .62) & (c[:, 1] > -.55) & (c[:, 1] < .35) & (c[:, 2] > -.35) & (c[:, 2] < .62)]
        P.append(samples(v, f, .005))
    return Space(np.concatenate(P), (-.58, -.50, -.30), (.58, .30, .58), .008)


def wheel():
    z = np.load(f'{HERE}/.cache/out/cars/pickup_in_raw.npz')
    return Space(samples(game(z['sw0_p'].astype(float)), z['sw0_t'].reshape(-1, 3).astype(int), .003), (-.42, -.42, -.12), (.42, .42, .40), .008)


def turned(deg):
    a = math.radians(deg)
    return np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1.0]])


KEYS = ('elbow', 'flex', 'side', 'roll')


def solve():
    room, own = cabin(), wheel()
    P = Problem('WHEEL', 'L')
    g = pickle.load(open(f'{HERE}/.cache/out/grip_WHEEL_L.pkl', 'rb'))
    R, t = g['R'], g['t']
    solid = P.h.solid
    skin = P.h.world(R, t, g['a'])
    few = np.random.default_rng(2).choice(np.nonzero(solid)[0], 900, False)
    n = (len(TURN), len(PIVOT))
    cost, joints = np.zeros(n), np.zeros((*n, 4))
    # Free space in millimetres: hand and sleeve to the cabin (the nearer one of both hands), sleeve to the wheel. Shoulder forward. Depth in the wheel.
    hand, gap, rim, lean, deep, swing = (np.zeros(n) for _ in range(6))
    hold = []
    for j, p in enumerate(PIVOT):
        A, b = P.pivot(R, t, p)
        v = (skin - t) @ R @ A.T + b
        hold.append((A, b, v))
        deep[:, j] = -P.F(v[solid]).min() * 1000
    x, th = CLOTH[:, 0], CLOTH[:, 1]
    up, fore = P.lengths
    # The sleeve was made for the shorter arm of the body model, its upper part is drawn out with the bone.
    x = np.where(x > fore, fore + (x - fore) * up / P.h.arm[0], x)
    for i, w in enumerate(TURN):
        Q = P.body @ turned(w)
        for j, (A, b, v) in enumerate(hold):
            q = ik.aimed(SHOULDER, Q @ b, Q @ A, up, fore, True, POLE, BEND)
            W, E, S = Q @ b, q['elbow'], q['shoulder']
            L = np.where((x < fore)[:, None], W + (E - W) * (x / fore)[:, None], E + (S - E) * ((x - fore) / up)[:, None])
            p = v[few] @ Q.T
            for m in (1, -1):
                hand[i, j] = min(hand[i, j] or 1e9, room(p * [m, 1, 1]).min() * 1000)
                gap[i, j] = min(gap[i, j] or 1e9, ((room(L * [m, 1, 1]) - th) * 1000).min())
            # The cuff ends at the wrist and lies against the rim there.
            rim[i, j] = ((own(L @ Q) - th) * 1000)[1:].min()
            joints[i, j] = [q['angles'][k] for k in KEYS]
            lean[i, j], swing[i, j] = q['miss'] * 1000, q['swivel']
            cost[i, j] = q['strain'] + ik.over(q['angles']) ** 2 * .5 + (lean[i, j] / 30) ** 2 * .5 + max(deep[i, j] - 2.7, 0) ** 2 + (PIVOT[j] / 30) ** 2 * .1
            cost[i, j] += max(6 - hand[i, j], 0) * .4 + max(8 - gap[i, j], 0) * .15 + max(4 - rim[i, j], 0) * .15
    # Cheapest way through all angles, big steps from one angle to the next cost extra.
    step = ((PIVOT[:, None] - PIVOT[None]) / 4) ** 2 * .04
    best, back = cost[0], []
    for row in cost[1:]:
        s = best[:, None] + step
        back.append(s.argmin(0))
        best = s.min(0) + row
    way = [int(best.argmin())]
    for b in back[::-1]:
        way.append(int(b[way[-1]]))
    J, I = np.array(way[::-1]), np.arange(len(TURN))
    q = joints[I, J]
    print('cost', round(float(best.min()), 2), 'depth in the wheel by turn about the rim, mm:', dict(zip(PIVOT[::2].astype(int).tolist(), deep[0, ::2].round(1).tolist())))
    print('   turn   pivot swing | elbow  flex  side  roll | hand-cabin sleeve-cabin sleeve-wheel | shoulder forward')
    for i, j in zip(I, J):
        print('   %4d   %4d  %4d  | %5d %5d %5d %5d | %7.1f mm %7.1f mm  %7.1f mm | %.1f mm' % (TURN[i], PIVOT[j], swing[i, j], *q[i], hand[i, j], gap[i, j], rim[i, j], lean[i, j]))
    at = lambda a, f: round(float(f(a[I, J])), 1)
    check = {k: [round(float(q[:, i].min())), round(float(q[:, i].max()))] for i, k in enumerate(KEYS)}
    check |= dict(hand_to_cabin_mm=at(hand, np.min), sleeve_to_cabin_mm=at(gap, np.min), sleeve_to_wheel_mm=at(rim, np.min), deepest_in_rim_mm=at(deep, np.max), shoulder_forward_mm=at(lean, np.max))
    print('  ', check)
    smooth = np.convolve(np.pad(PIVOT[J], 2, mode='reflect', reflect_type='odd'), [.1, .22, .36, .22, .1], 'valid')
    return [round(float(x), 2) for x in smooth], check


if __name__ == '__main__':
    pivot, check = solve()
    e = game((EYE - HUB)[None])[0]
    put = lambda v: [round(float(x), 4) for x in np.array(v) - e]
    out = dict(turn=[round(float(x), 2) for x in TURN], pivot=pivot, upper=UPPER, bend=BEND, shoulder=put(SHOULDER), pole=put(POLE), check=check,
               # Share of the light outside that is everywhere in the cabin, FILL in src/client/render/cockpit.ts.
               fill=.085)
    json.dump(out, open(f'{HERE}/../data/steering.json', 'w'), indent=1)
