"""Boots and shoes of the fighters, drawn from their side view and outline: rings run from the top of the shaft round the heel to the toe, the sole follows the outline.
Left foot in the rest position of body.py, the right one is its mirror. Pieces: (vertices, quads, uv per corner, names of the zones)."""
import numpy as np
from body import Body

# Way of the foot on the ground: heel at 0, metres to the toe.
LENGTH = .298


def cr(x, xs, ys):
    """Smooth curve through points (monotone cubic)."""
    from scipy.interpolate import PchipInterpolator
    return PchipInterpolator(xs, ys, axis=0, extrapolate=True)(x)


class Last:
    """Frame of the left foot: s = from the heel to the toe, y = up, x = outwards."""

    def __init__(self, body):
        h, t = body.sided('foot', 'L'), body.sided('toe', 'L')
        d = (t - h) * [1, 0, 1]
        a = np.arctan2(-d[0], -d[2])
        self.f = np.array([-np.sin(a), 0, -np.cos(a)])
        self.o = np.array([-np.cos(a), 0, np.sin(a)])
        self.ankle = h
        self.heel = h * [1, 0, 1] - self.f * .078
        self.knee = body.sided('shin', 'L')

    def at(self, s, y, x):
        s, y, x = (np.asarray(q, float)[..., None] for q in (s, y, x))
        return self.heel + self.f * s + self.o * x + np.array([0, 1.0, 0]) * y

    def lean(self, y):
        """The leg stands a little inwards above the ankle: shift to the front and outwards at a height."""
        k = np.clip((np.asarray(y) - self.ankle[1]) / (self.knee[1] - self.ankle[1]), 0, 1)
        d = self.knee - self.ankle
        return k * (d @ self.f), k * (d @ self.o)


def side_view(top):
    """Front and back line of the upper from the top of the shaft to the toe: s, y for a run of 0..1, half widths outwards and inwards, how square the ring is."""
    if top > .2:
        t = [0, .10, .22, .34, .43, .50, .57, .64, .71, .78, .85, .91, .96, 1]
        A = [(.127, .246), (.126, .222), (.125, .186), (.127, .152), (.134, .128), (.145, .112), (.160, .099), (.178, .087), (.200, .079), (.222, .074), (.246, .070), (.267, .063), (.2845, .049), (.2935, .031)]
        B = [(.028, .250), (.027, .224), (.0245, .186), (.018, .146), (.0095, .108), (.003, .070), (.004, .024), (.045, .014), (.105, .013), (.150, .013), (.200, .013), (.240, .015), (.272, .018), (.2915, .023)]
        W = [(.047, .047), (.0465, .0465), (.045, .045), (.0425, .0425), (.040, .040), (.0392, .0382), (.0395, .0380), (.0410, .0375), (.0445, .0400), (.0498, .0455), (.0520, .0500), (.0482, .0482), (.0345, .0355), (.0135, .0145)]
    else:
        t = [0, .12, .24, .36, .46, .56, .66, .76, .85, .92, .97, 1]
        A = [(.118, .122), (.126, .114), (.137, .105), (.151, .095), (.166, .086), (.184, .078), (.205, .072), (.228, .067), (.252, .061), (.272, .050), (.286, .037), (.2925, .026)]
        B = [(.012, .098), (.008, .080), (.004, .058), (.004, .022), (.036, .010), (.085, .010), (.130, .010), (.180, .010), (.226, .011), (.262, .014), (.282, .018), (.2905, .021)]
        W = [(.0370, .0370), (.0375, .0375), (.0380, .0375), (.0382, .0368), (.0388, .0362), (.0410, .0370), (.0455, .0415), (.0490, .0465), (.0475, .0475), (.0385, .0395), (.0245, .0255), (.0110, .0120)]
    return np.array(t), np.array(A), np.array(B), np.array(W)


def upper(L, top=.246, along=46, around=40, swell=0.0):
    """Leather part as rings x points. Point 0 lies on the front line, a quarter round is the outer side."""
    t, A, B, W = side_view(top)
    u = np.linspace(0, 1, along)
    a, b, w = cr(u, t, A), cr(u, t, B), cr(u, t, W)
    th = np.arange(around) / around * 2 * np.pi
    c, s = np.cos(th), np.sin(th)
    P = np.zeros((along, around, 3))
    for i in range(along):
        m, h = (a[i] + b[i]) / 2, (a[i] - b[i]) / 2
        # The lower half of the rings of the foot is flat below, with a firm edge.
        flat = np.interp(u[i], [.45, .62], [0, 1]) if top > .2 else np.interp(u[i], [.28, .5], [0, 1])
        p = np.where(c < 0, 1 - .80 * flat, 1 - .10 * flat)
        q = np.where(c < 0, 1 - .45 * flat, 1.0)
        x = np.sign(s) * np.abs(s) ** p
        y = np.sign(c) * np.abs(c) ** q
        wd = np.where(s >= 0, w[i, 0], w[i, 1]) + swell
        sy = m + h * (1 + swell / max(np.linalg.norm(h), .01)) * y[:, None]
        ls, lx = L.lean(sy[:, 1])
        P[i] = L.at(sy[:, 0] + ls, sy[:, 1], x * wd + lx)
    return u, P


def outline(L, n=60, grow=.0045, low=False):
    """Edge of the sole on the ground: from the heel round the outer side to the toe and back."""
    s = np.array([-.002, .004, .018, .045, .085, .125, .165, .200, .230, .256, .277, .290, .2955])
    o = np.array([0, .018, .0325, .0385, .0375, .0385, .0440, .0495, .0495, .0430, .0300, .0150, 0])
    i = np.array([0, .018, .0320, .0365, .0330, .0325, .0390, .0460, .0480, .0430, .0310, .0160, 0])
    if low:
        o, i = o * .955, i * .955
    a = np.linspace(0, np.pi, n // 2 + 1)
    q = (1 - np.cos(a)) / 2
    S = s[0] + (s[-1] - s[0]) * q
    f = lambda k: np.sqrt(np.maximum(cr(S, s, k ** 2), 0))
    O = np.stack([S, f(o)], 1)
    I = np.stack([S, -f(i)], 1)[::-1]
    p = np.concatenate([O[:-1], I[:-1]])
    d = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    nrm = np.stack([-d[:, 1], d[:, 0]], 1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    if ((p - p.mean(0)) * nrm).sum() < 0:
        nrm = -nrm
    return p + nrm * grow, nrm


def spring(s):
    """The toe of the sole stands off the ground a little."""
    return .010 * np.clip((s - .215) / .085, 0, 1) ** 2


def grid(P, closed=True, uv=(1, 1)):
    n, m = P.shape[:2]
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m if closed else m - 1), indexing='ij')
    k = (j + 1) % m
    f = np.stack([i * m + j, i * m + k, (i + 1) * m + k, (i + 1) * m + j], -1).reshape(-1, 4)
    q = np.stack([np.stack([j, i], -1), np.stack([j + 1, i], -1), np.stack([j + 1, i + 1], -1), np.stack([j, i + 1], -1)], -2).reshape(-1, 4, 2).astype(float)
    return P.reshape(-1, 3), f, q


def sole(L, thick=(.030, .021), low=False, n=72, lugs=True):
    """Side of the sole with its tread, and the bottom."""
    p, nrm = outline(L, n, low=low)
    s = p[:, 0]
    th = np.interp(s, [.02, .09, .13, .2, .3], [thick[0], thick[0] * .97, thick[1], thick[1], thick[1] + .002])
    lift = spring(s)
    # The last ring lies under the leather.
    lev = [(0.0, -.0035), (.10, -.0008), (.45, .0006), (.80, .0012), (.94, .0002), (1.0, -.0030), (.97, -.0150)]
    R = []
    for k, (y, g) in enumerate(lev):
        q = p + nrm * g
        if lugs and k < 2:
            # Every other pair of points stands back: the tread is seen from the side.
            q = q - nrm * (.0032 * ((np.arange(n) // 2) % 2))[:, None]
        R.append(L.at(q[:, 0], lift + th * y, q[:, 1]))
    return np.array(R), p


def fan(ring, c, up):
    """Closes a ring with a flat cap: vertices are the ring and rings inside of it."""
    n = len(ring)
    R = [ring] + [c + (ring - c) * k for k in (.66, .33, .02)]
    return np.array(R)


def laces(L, top=.246, rows=8):
    """Crossed laces over the tongue: thin tubes as strips of quads."""
    t, A, B, W = side_view(top)
    u0, u1 = (.06, .60) if top > .2 else (.02, .42)
    k = np.linspace(u0, u1, rows)
    a = cr(k, t, A)
    d = np.gradient(a, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    out = []

    def pt(i, side, up):
        n = np.array([d[i][1], -d[i][0]])
        n = n if n[0] > 0 or n[1] > 0 else -n
        w = .0165 if top > .2 else .0145
        q = a[i] + n * (up - .0045 * abs(side) ** 2)
        ls, lx = L.lean(q[1])
        return L.at(q[0] + ls, q[1], side * w + lx)
    for i in range(rows - 1):
        for s in (-1, 1):
            c = [pt(i, s, .0012), pt(i, s * .5, .0052), (pt(i, 0, .0062) + pt(i + 1, 0, .0062)) / 2, pt(i + 1, -s * .5, .0040 if s > 0 else .0052), pt(i + 1, -s, .0012)]
            out.append(tube(np.array(c), .0019))
    return out


def tube(c, r, n=5):
    """Tube along points as a grid of rings."""
    from scipy.interpolate import CubicSpline
    q = CubicSpline(np.linspace(0, 1, len(c)), c, axis=0)(np.linspace(0, 1, 7))
    d = np.gradient(q, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    u = np.cross(d, [0, 0, 1.0])
    u /= np.maximum(np.linalg.norm(u, axis=1, keepdims=True), 1e-9)
    v = np.cross(d, u)
    a = np.arange(n) / n * 2 * np.pi
    return q[:, None] + r * (u[:, None] * np.cos(a)[None, :, None] + v[:, None] * np.sin(a)[None, :, None])


def collar(P, depth=.012, wall=.006):
    """The top edge of the shaft is padded and turns in."""
    c = P[0].mean(0)
    up = np.array([0, 1.0, 0])
    r = P[0] - c
    l = np.linalg.norm(r, axis=1, keepdims=True)
    i = r / l
    return np.array([c + i * (l - wall * 1.05) - up * depth, c + i * (l - wall) + up * .000, c + i * (l - wall * .5) + up * .0032, c + i * l + up * .0008])


if __name__ == '__main__':
    import sys
    sys.path.insert(0, '/tmp/claude-0/s/222343704503/scratchpad/body')
    from look import sheet, view
    b = Body()
    L = Last(b)
    ims = []
    for top in (.246, .122):
        u, P = upper(L, top)
        C = collar(P)
        S, p = sole(L, (.030, .021) if top > .2 else (.022, .016), top < .2)
        parts = [(*grid(P)[:2], (.09, .08, .07)), (*grid(C)[:2], (.09, .08, .07)), (*grid(S)[:2], (.03, .03, .03))]
        parts += [(*grid(q)[:2], (.02, .02, .02)) for q in laces(L, top, 8 if top > .2 else 5)]
        parts.append((b.P[:13380], b.faces[(b.P[b.faces][:, :, 1] > (.18 if top > .2 else .09)).all(1)], (.5, .4, .3)))
        for a in (-90, -40, 0, 150):
            ims.append(view(parts, yaw=a, pitch=18, at=(-.21, .12, -.08), height=.36, size=(420, 420)))
    sheet(ims, '/tmp/claude-0/s/222343704503/scratchpad/body/boots.jpg', 4)
