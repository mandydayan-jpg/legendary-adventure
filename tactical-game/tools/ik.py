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


def over(a):
    """Degrees beyond the limits, worst joint."""
    return max(max(lo - a[k], a[k] - hi, 0) for k, (lo, hi) in LIMITS.items())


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
    return dict(elbow=E, shoulder=S, angles=q, swivel=g, miss=miss, strain=c)
