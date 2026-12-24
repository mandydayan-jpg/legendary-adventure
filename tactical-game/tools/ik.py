"""Two bone arm with limited joints. The hand is given by the weapon, the shoulder by the body, the elbow is the only thing left to choose.
src/client/render/ik.ts is the same solution for the running game, tests/ik.test.ts compares both."""
import math
import numpy as np

# Usual range of motion in degrees. elbow: 0 = straight. flex: + towards the palm. side: + towards the thumb. roll: + palm up, - palm down, 0 = thumb up.
LIMITS = dict(elbow=(5, 140), flex=(-60, 65), side=(-40, 25), roll=(-80, 85))
REACH = .985
# How far the elbow may swing out from hanging straight down. The arm in front of the chest can also go inwards, under the weapon.
SWING = dict(R=(-5.0, 95.0), L=(-35.0, 80.0))


def unit(v):
    return v / max(np.linalg.norm(v), 1e-12)


def angles(S, E, W, R, left):
    """R: columns = hand axis (wrist to knuckles), thumb side, palm."""
    f = unit(W - E)
    d, s, n = R[:, 0], R[:, 1], R[:, 2]
    a = unit(S - E)
    up = unit(a - f * (a @ f))
    t = unit(s - f * (s @ f))
    roll = math.atan2(np.cross(up, t) @ f, up @ t) * (-1 if left else 1)
    return dict(elbow=math.degrees(math.acos(max(-1, min(1, -(a @ f))))), flex=math.degrees(math.atan2(-(f @ n), f @ d)), side=math.degrees(math.asin(max(-1, min(1, -(f @ s))))), roll=math.degrees(roll))


def strain(a):
    """0 = relaxed, 1 = at the limit of one joint."""
    c = 0.0
    for k, (lo, hi) in LIMITS.items():
        if k == 'elbow':
            continue
        c += (a[k] / (hi if a[k] > 0 else -lo)) ** 4
    return c


def over(a, margin=0.0):
    """Degrees beyond the limits, or nearer to them than margin, worst joint."""
    return max(max(lo + margin - a[k], a[k] - hi + margin, 0) for k, (lo, hi) in LIMITS.items())


def solve(S, W, R, up, fore, left, prefer=0.0, swing=SWING['R']):
    """Returns elbow, angles and by how much the wrist is out of reach. prefer: swivel in degrees, 0 = elbow straight down, + = outwards."""
    S, W = np.asarray(S, float), np.asarray(W, float)
    D = W - S
    r = np.linalg.norm(D)
    miss = max(0.0, r - (up + fore) * REACH)
    if miss:
        # The shoulder comes forward, the arm itself never gets longer.
        S = S + D / r * miss
        D = W - S
        r = np.linalg.norm(D)
    r = max(r, abs(up - fore) + .02)
    u = unit(D)
    a = (up * up - fore * fore + r * r) / (2 * r)
    h = math.sqrt(max(0.0, up * up - a * a))
    down = np.array([0, -1.0, 0])
    e1 = unit(down - u * (down @ u))
    e2 = np.cross(u, e1) * (1 if left else -1)
    # + swivel = away from the body on both sides.
    if e2[0] * (-1 if left else 1) < 0:
        e2 = -e2
    best = None

    def at(g):
        p = math.radians(g)
        E = S + u * a + (e1 * math.cos(p) + e2 * math.sin(p)) * h
        q = angles(S, E, W, R, left)
        return strain(q) + ((g - prefer) / 75) ** 2 * .35, E, q
    lo, hi, n = swing[0], swing[1], 13
    for _ in range(4):
        for g in np.linspace(lo, hi, n):
            c = at(g)
            if best is None or c[0] < best[0][0]:
                best = (c, g)
        w = (hi - lo) / (n - 1)
        lo, hi, n = max(swing[0], best[1] - w), min(swing[1], best[1] + w), 5
    (c, E, q), g = best
    # The bottom of the parabola through the last three, so that the elbow glides instead of moving in small steps.
    if swing[0] < g - w and g + w < swing[1]:
        l, r2 = at(g - w)[0], at(g + w)[0]
        k = l - 2 * c + r2
        if k > 1e-9:
            g = g + max(-w, min(w, w * (l - r2) / (2 * k)))
            c, E, q = at(g)
    return dict(elbow=E, shoulder=S, angles=q, swivel=g, miss=miss, strain=c)


def aimed(S, W, R, up, fore, left, pole, bend):
    """The elbow lies on the side of a fixed point, its pole target, and is always bent by at least so many degrees: before the arm gets straighter,
    the shoulder comes forward."""
    S, W, pole = (np.asarray(x, float) for x in (S, W, pole))
    D = W - S
    r = np.linalg.norm(D)
    miss = max(0.0, r - math.sqrt(up * up + fore * fore + 2 * up * fore * math.cos(math.radians(bend))))
    S = S + D / r * miss
    r -= miss
    u = unit(D)
    a = (up * up - fore * fore + r * r) / (2 * r)
    k = pole - S
    E = S + u * a + unit(k - u * (k @ u)) * math.sqrt(max(0.0, up * up - a * a))
    q = angles(S, E, W, R, left)
    e1 = unit(u * u[1] - [0, 1.0, 0])
    e2 = np.cross(u, e1)
    if e2[0] * (-1 if left else 1) < 0:
        e2 = -e2
    return dict(elbow=E, shoulder=S, angles=q, swivel=math.degrees(math.atan2((E - S) @ e2, (E - S) @ e1)), miss=miss, strain=strain(q))


if __name__ == '__main__':
    # Random hands around a weapon, solved here. tests/ik.test.ts must get the same.
    import json, os
    rng, out = np.random.default_rng(11), []
    while len(out) < 60:
        left = len(out) % 2 == 0
        m = -1.0 if left else 1.0
        S = np.array([m * rng.uniform(.08, .26), rng.uniform(-.24, -.08), rng.uniform(.24, .42)])
        W = np.array([m * rng.uniform(-.02, .08), rng.uniform(-.16, .0), rng.uniform(-.24, .16)])
        d = unit(np.array([-m * rng.uniform(-.1, .8), rng.uniform(-.2, .3), -rng.uniform(.4, 1)]))
        t = rng.normal(size=3) * .4 + [0, .9, -.1]
        t = unit(t - d * (t @ d))
        R = np.stack([d, t, np.cross(d, t) * (1 if left else -1)], 1)
        a = solve(S, W, R, .2642, .2694, left, 20 if not left else 0, SWING['L' if left else 'R'])
        if a['strain'] > 6:
            continue
        out.append(dict(left=left, S=S.tolist(), W=W.tolist(), d=R[:, 0].tolist(), s=R[:, 1].tolist(), n=R[:, 2].tolist(), up=.2642, fore=.2694, prefer=0 if left else 20,
                        elbow=a['elbow'].tolist(), shoulder=a['shoulder'].tolist(), swivel=a['swivel'], miss=a['miss'], angles=a['angles']))
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../tests/fixtures/ik.json')
    json.dump(out, open(p, 'w'))
    print(len(out), 'cases')
