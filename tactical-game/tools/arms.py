"""Arm of the soldier for the first person view: glove and sleeve as one skinned mesh in two levels of detail with a texture set.
Vertices are in metres in the rest position of the arm, no object carries a scale or a rotation of its own. Only the left arm is stored, the client mirrors it.
usage: python arms.py [texture width] -> .cache/out/guns/arms*.png and public/assets/guns/arms.*"""
import json, math, os, sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
import human as H
import sleeve
from bl import activate, apply_mods, reset, smart_uv
from glove import CUFF, glove, mesh, normals
from pack import avif, container
from rig import BONES, HAND, IX, NAMES, PARENT, Arm
from texel import fbm, linear, noise, raster, slope, spread, srgb, step, tangent, tilt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT, DST = f'{HERE}/.cache/out/guns', f'{HERE}/../public/assets/guns'
MM = .001
# Share of the texture height that belongs to the glove, the rest is the sleeve.
SPLIT = .64
# Two helpers next to the 23 bones: half of the bend at the elbow, half way of the turning forearm.
ELBOW, MID = len(BONES), len(BONES) + 1
FABRIC, LEATHER, RUBBER, STRAP, OLIVE, DUST = (linear(c) for c in (0x6f6147, 0x4e412d, 0x2b2a27, 0x57503d, 0x62654a, 0xb59d78))


# ---------------------------------------------------------------- glove
def unwrap(a):
    """UV map of the coarse hand and of the subdivided one. Vertex order as in glove.py."""
    reset()
    fv, _, _ = H.faces()
    P = a.P[:13380]
    W, E = a.head[IX['hand']], a.head[IX['fore']]
    back = (P - W) @ H.unit(E - W)
    keep = (a.share > .5) & (back < CUFF + .012)
    f = fv[(fv < 13380).all(1)]
    f = f[keep[f].all(1)]
    ids, inv = np.unique(f, return_inverse=True)
    o = mesh(P[ids], inv.reshape(-1, 4), None, 'glove')
    smart_uv(o, angle=62, margin=.004)

    def loops(o):
        me = o.data
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers['atlas'].uv.foreach_get('vector', uv)
        return np.array([p.vertices[:] for p in me.polygons]), uv.reshape(-1, 4, 2)
    low = loops(o)
    m = o.modifiers.new('s', 'SUBSURF')
    m.levels = m.render_levels = 1
    apply_mods(o)
    return low, loops(o)


class Glove:
    def __init__(self, a):
        self.a = a
        self.v, self.f, self.w, self.n = glove()
        (self.lf, self.luv), (hf, huv) = unwrap(a)
        assert len(hf) == len(self.f) and (np.sort(hf, 1) == np.sort(self.f, 1)).all(), 'the subdivided hand changed, run glove.py again'
        # The cached faces may run the other way round.
        turn = np.argmax(hf[:, None, :] == self.f[:, :, None], axis=2)
        self.uv = np.take_along_axis(huv, turn[..., None], 1)
        flipped = (self.f[0] != hf[0]).any()
        if flipped:
            self.lf, self.luv = self.lf[:, ::-1], self.luv[:, ::-1]
        self.W = a.head[IX['hand']]
        self.F = np.stack([a.d, a.s, a.n], 1)
        self.link = self.w.argmax(1)
        # Direction of the palm side for every vertex, blended like the skin.
        p = np.tile(a.n, (len(BONES), 1))
        for i, n in enumerate(NAMES):
            if n.startswith('f') and n != 'fore':
                p[i] = H.unit(np.cross(a.axis[i], H.unit(a.tail[i] - a.head[i])))
            elif n.startswith('t') and n != 'twist':
                p[i] = H.unit(a.n - .4 * a.s)
        q = self.w @ p
        self.side = (self.n * q / np.linalg.norm(q, axis=1, keepdims=True)).sum(1)

    def relief(self, P, side, link):
        """Height in millimetres and what the surface is made of, for points on the bare glove."""
        a, r = self.a, (P - self.W) @ self.F / MM
        d, s = r[:, 0], r[:, 1]
        h = np.zeros(len(P))
        dorsal = step(.05, -.25, side)
        # Leather on the palm side, sewn on.
        wob = noise(P, .02, 11) * .06
        edge = side + wob + .10 - .55 * step(-2, -8, d)
        leather = step(-.02, .02, edge)
        h += leather * .45
        seam = np.exp(-((edge - .13) / .035) ** 2) * (d > -4)
        along = d + s * .35
        dash = step(.12, .22, np.abs((along / 3.1) % 1 - .5)) * -1 + 1
        h += seam * (dash * .38 - .22)
        # Creases at the joints of the fingers.
        crease = np.zeros(len(P))
        jit = noise(P, .006, 3)
        for f in (1, 2, 3, 4, 5):
            name = 't' if f == 1 else f'f{f}'
            bones = [IX[f'{name}{j}'] for j in (1, 2, 3)]
            on = np.isin(link, bones)
            for j in (2, 3) if f > 1 else (3,):
                b = IX[f'{name}{j}']
                u = H.unit(a.tail[b] - a.head[b])
                x = ((P - a.head[b]) @ u) / MM + jit * .8
                k = on * np.exp(-(x / 6.0) ** 2)
                h += k * (1 - dorsal) * -.55 * (np.exp(-((x + 2.6) / .8) ** 2) + np.exp(-(x / .7) ** 2) * .8 + np.exp(-((x - 2.4) / .8) ** 2))
                h += k * dorsal * .34 * np.cos(2 * math.pi * x / 3.3 + jit * 1.6)
                crease += k
        # Folds of the palm run across the hand.
        inside = (1 - dorsal) * np.isin(link, HAND[:5]) * step(4, 14, d)
        fold = noise(np.stack([d * 2.6, s * .7, r[:, 2] * .5], 1) * MM, .012, 21)
        h += inside * -.5 * step(.35, .75, np.abs(fold))
        h += fbm(P, .011, 2, 5) * .16
        # Padded knuckle guard over the four base joints.
        K = np.array([(a.head[IX[f'f{f}1']] - self.W) @ self.F / MM for f in (5, 4, 3, 2)])
        o = np.argsort(K[:, 1])
        line = np.interp(s, K[o, 1], K[o, 0])
        x, lo, hi = d - line + 4.0, K[:, 1].min() - 8.5, K[:, 1].max() + 8.5
        qx, qs = np.abs(x) - 12.5 + 6, np.abs(s - (lo + hi) / 2) - (hi - lo) / 2 + 6
        sd = np.hypot(np.maximum(qx, 0), np.maximum(qs, 0)) + np.minimum(np.maximum(qx, qs), 0) - 6
        up = step(.0, -.35, side)
        guard = step(.4, -.4, sd) * up
        h += up * 2.6 * (1 - (1 - np.clip(-sd / 4.5, 0, 1)) ** 2)
        for m in (K[o, 1][1:] + K[o, 1][:-1]) / 2:
            h -= guard * 1.5 * np.exp(-((s - m) / 1.1) ** 2)
        h -= guard * .5 * np.exp(-(x / .8) ** 2)
        rubber = guard
        # Smaller pads on the backs of the fingers.
        for f in (2, 3, 4, 5):
            for j, back, front in ((1, 17, 8), (2, 6.5, 6)):
                b = IX[f'f{f}{j}']
                L = np.linalg.norm(a.tail[b] - a.head[b]) / MM
                u = H.unit(a.tail[b] - a.head[b])
                q = P - a.head[b]
                x, y = (q @ u) / MM, (q @ a.axis[b]) / MM
                c, e = (back + L - front) / 2, (L - front - back) / 2
                qx, qy = np.abs(x - c) - e + 2.5, np.abs(y) - 5.6 + 2.5
                sd = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - 2.5
                m = (link == b) * up
                h += m * 1.25 * (1 - (1 - np.clip(-sd / 2.4, 0, 1)) ** 2) - m * .45 * np.exp(-((x - c) / .6) ** 2) * (sd < -1)
                rubber = np.maximum(rubber, m * step(.3, -.3, sd))
        # Strap around the wrist with a tab on the back of the hand, elastic on the inside.
        band = step(-27.5, -26.5, d) * step(-3.5, -4.5, d)
        h += band * 1.15
        tab = band * step(-17, -16, s) * step(15, 14, s) * dorsal
        h += tab * 1.0
        line = np.minimum(np.minimum(np.abs(d + 25.0), np.abs(d + 6.0)), np.where(np.abs(d + 15.5) < 9.5, np.minimum(np.abs(s + 14.5), np.abs(s - 12.5)), 9))
        dash = (np.abs((np.where(np.abs(d + 25) < 1, s, d) / 2.6) % 1 - .5) < .34)
        h += tab * np.exp(-(line / .45) ** 2) * np.where(dash, .25, -.25)
        h += band * (1 - dorsal) * .3 * np.sin(2 * math.pi * s / 3.4)
        hem = step(-46, -47, d)
        h += hem * .6
        weave = np.sin(2 * math.pi * d / .95) * np.sin(2 * math.pi * s / .95)
        soft = (1 - leather) * (1 - rubber) * (1 - band)
        h += soft * .035 * weave + leather * (1 - band) * .05 * fbm(P, .0013, 2, 31) + rubber * .02 * noise(P, .0008, 33)
        return h, dict(leather=leather * (1 - band) * (1 - rubber), rubber=rubber, strap=band, seam=seam, crease=np.clip(crease, 0, 1), dorsal=dorsal, d=d, s=s, tab=tab)

    def paint(self, P, h, m):
        """Linear colour, roughness and how much of the cloth structure shows."""
        c = np.tile(FABRIC, (len(P), 1))
        rough = np.full(len(P), .92)
        for k, col, ro in (('leather', LEATHER, .70), ('strap', STRAP, .88), ('rubber', RUBBER, .56)):
            t = m[k][:, None]
            c = c * (1 - t) + col * t
            rough = rough * (1 - m[k]) + ro * m[k]
        c = c * (1 + .13 * fbm(P, .03, 3, 41) + .10 * noise(P, .0016, 43))[:, None]
        # Worn where it sticks out, darker in the creases, sand in the cloth.
        c = c * (1 - .28 * m['crease'] * step(.0, -.5, h))[:, None]
        worn = m['leather'] * step(.15, .7, fbm(P, .009, 3, 45) + .25)
        c = c * (1 + .35 * worn)[:, None]
        rough = rough - .12 * worn
        tip = m['rubber'] * step(2.4, 3.4, h) * step(-.2, .5, noise(P, .004, 46))
        c = c * (1 + .55 * tip)[:, None]
        dust = np.clip(.10 + .30 * step(-.1, .7, fbm(P, .024, 3, 47)) * (1 - .55 * m['leather']) - .10 * m['strap'], 0, 1)
        c = c * (1 - dust[:, None]) + DUST * dust[:, None] * .75
        return c, np.clip(rough + .06 * dust, .3, 1), (1 - m['leather']) * (1 - m['rubber'])


# ---------------------------------------------------------------- sleeve
class Sleeve:
    def __init__(self, a):
        z = np.load(sleeve.CACHE)
        v, self.s, self.L1, self.end = z['v'], z['s'], float(z['L1']), float(z['end'])
        # The simulation buckles into many small ripples of the same size. They are held back, unevenly, the large folds stay.
        big = gaussian_filter(v, (3.2, 2.0, 0), mode=('nearest', 'wrap', 'nearest'))
        k = np.clip(.42 + .30 * noise(v, .075, 81) + .16 * noise(v, .03, 82), .12, .85)[..., None]
        cuff = step(.0, .02, self.s - self.s[0])[:, None, None]
        v = big + (v - big) * (k * cuff + 1 - cuff)
        # The loose edge at the shoulder is left out, the end is closed by a round lid.
        n = len(self.s) - 5
        self.v, self.s = v[:n], self.s[:n]
        self.n, self.m = self.v.shape[:2]
        self.soft = gaussian_filter(self.v, (1.0, 1.0, 0), mode=('nearest', 'wrap', 'nearest'))
        self.C = gaussian_filter(self.v.mean(1), (2, 0), mode='nearest')

    def at(self, i, j, soft=False):
        """Point for fractional ring and place on the ring."""
        g = self.soft if soft else self.v
        # Rings before the first and after the last count like those.
        return np.stack([map_coordinates(np.pad(g[..., k], ((0, 0), (4, 4)), 'wrap'), [np.clip(i, 0, self.n - 1), np.asarray(j) % self.m + 4], order=3, mode='nearest') for k in range(3)], -1)

    def grid(self, along, around):
        """Low mesh: rings, closer together at the cuff and at the elbow, closed at the shoulder."""
        x = np.linspace(0, 1, 400)
        s = START = self.s[0] + (self.s[-1] - self.s[0]) * x
        dens = 1 + 1.2 * np.exp(-((s - .03) / .05) ** 2) + .8 * np.exp(-((s - self.L1) / .06) ** 2)
        c = np.cumsum(dens)
        i = np.interp(np.linspace(c[0], c[-1], along), c, x) * (self.n - 1)
        j = np.arange(around + 1) / around * self.m
        I, J = np.meshgrid(i, j, indexing='ij')
        P = self.at(I, J, True)
        uv = np.stack([np.broadcast_to((i / (self.n - 1) * .955 + .004)[:, None], I.shape), SPLIT + .004 + (1 - SPLIT - .008) * np.broadcast_to(j[None] / self.m, I.shape)], -1)
        # Round lid like the ball of the shoulder. The inside of the cuff is a strip that turns back into the sleeve.
        c = P[-1, :-1].mean(0)
        ax = H.unit(self.C[-1] - self.C[-8])
        far = P[-1] - c
        far = far - (far @ ax)[:, None] * ax
        rad = np.linalg.norm(far[:-1], axis=1).mean()
        lid = []
        for t in range(1, LID + 1):
            g = math.pi / 2 * t / LID
            lid.append((c + (P[-1] - c) * max(math.cos(g), .015) + ax * rad * .82 * math.sin(g), np.stack([np.full(around + 1, .959 + .028 * t / LID), uv[-1, :, 1]], 1)))
        c0 = P[0, :-1].mean(0)
        a0 = H.unit(self.C[5] - self.C[0])
        inner = [(c0 + (P[0] - c0) * k + a0 * q, np.stack([np.full(around + 1, .991 + t), uv[0, :, 1]], 1)) for k, q, t in ((.86, .030, .008), (.93, .0012, .002), (1.0, 0, 0))]
        P = np.concatenate([[p for p, _ in inner], P, [p for p, _ in lid]])
        uv = np.concatenate([[u for _, u in inner], uv, [u for _, u in lid]])
        s = np.concatenate([[self.s[0]] * 3, np.interp(i, np.arange(self.n), self.s), [self.s[-1]] * LID])
        n, m = P.shape[:2]
        a, b = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij')
        q = np.stack([a * m + b, a * m + b + 1, (a + 1) * m + b + 1, (a + 1) * m + b], -1).reshape(-1, 4)
        return P.reshape(-1, 3), uv.reshape(-1, 2), q, np.repeat(s, m), m

    def weights(self, s):
        """Bones along the arm: turning part of the forearm, half way, forearm, half bend, upper arm."""
        L = self.L1
        node = [(.050, IX['twist']), (.115, MID), (.185, IX['fore']), (L - .060, IX['fore']), (L + .002, ELBOW), (L + .064, IX['upper'])]
        w = np.zeros((len(s), len(BONES) + 2))
        w[s <= node[0][0], node[0][1]] = 1
        w[s >= node[-1][0], node[-1][1]] = 1
        for (x0, b0), (x1, b1) in zip(node, node[1:]):
            k = (s > x0) & (s < x1) if b1 != node[-1][1] else (s > x0) & (s < x1)
            t = (s[k] - x0) / (x1 - x0)
            t = t * t * (3 - 2 * t)
            w[k, b0] += 1 - t
            w[k, b1] += t
        return w / np.maximum(w.sum(1, keepdims=True), 1e-9)

    def relief(self, P, s, j):
        """s: metres from the wrist along the cloth, j: place around it in 0..1."""
        x = s / MM - self.s[0] / MM
        y = j * 300
        q = np.stack([s, j * .30, 0 * s], 1)
        h = fbm(q * [1, 1.7, 1], .016, 3, 61) * .30 + fbm(q * [1.6, 1, 1], .006, 2, 65) * .08
        band = step(41.2, 40.4, x)
        h += band * .9
        near = np.minimum(np.abs(x - 38.4), np.abs(x - 2.6))
        dash = np.abs((y / 3.0) % 1 - .5) < .33
        h += np.exp(-(near / .45) ** 2) * np.where(dash, .26, -.26)
        # Slit and button of the cuff on the outside, one long seam below.
        out = .12
        slit = np.abs((j - out + .5) % 1 - .5) * 300
        h -= band * .9 * np.exp(-((slit - 9) / .6) ** 2) * (((j - out + .5) % 1 - .5) > 0)
        c = np.hypot(((j - out + .5) % 1 - .5) * 300 - 1, x - 20.5)
        button = step(5.9, 5.3, c)
        h += button * (1.5 - .5 * step(4.4, 3.6, c)) - button * .9 * (np.minimum(np.hypot(np.abs(((j - out + .5) % 1 - .5) * 300 - 1) - 1.1, np.abs(x - 20.5) - 1.1), 9) < .55)
        long = np.abs((j - .62 + .5) % 1 - .5) * 300
        h += (1 - band) * (.45 * np.exp(-(long / 3.0) ** 2) - .5 * np.exp(-((long - 3.6) / .5) ** 2) - .3 * np.exp(-(long / .5) ** 2))
        return h, dict(band=band, button=button, stitch=np.exp(-(near / .5) ** 2) * dash, long=long, x=x)

    def paint(self, P, s, j, h, cav, m):
        q = np.stack([s, j * .30, 0 * s], 1)
        c = np.tile(OLIVE, (len(P), 1))
        c = c * (1 + .10 * fbm(q, .09, 3, 71) + .06 * noise(q, .0022, 73))[:, None]
        # Bleached on the ridges of the folds, darker in their depth.
        c = c * (1 + .13 * np.clip(cav, -1, 1))[:, None]
        c = c * (1 - .12 * m['stitch'])[:, None]
        t = m['button'][:, None]
        c = c * (1 - t) + linear(0x46452f) * t
        dust = np.clip(.07 + .13 * step(-.1, .9, fbm(q, .07, 4, 75) + .25 * step(.12, .30, s)) + .06 * m['band'], 0, .4)
        c = c * (1 - dust[:, None]) + DUST * dust[:, None] * .78
        return c, np.where(m['button'] > .5, .5, .93), 1 - m['button']


# ---------------------------------------------------------------- everything together
def occlusion(P, N, F, reach=.045, rays=40):
    t = BVHTree.FromPolygons(P.tolist(), F.tolist())
    rng = np.random.default_rng(5)
    out = np.ones(len(P))
    for i, (p, n) in enumerate(zip(P, N)):
        d = rng.normal(size=(rays, 3))
        d = d / np.linalg.norm(d, axis=1, keepdims=True) + n * 1.02
        o = Vector(p + n * .0012)
        s = 0.0
        for q in d:
            x = t.ray_cast(o, Vector(q), reach)[3]
            s += 1 if x is None else (x / reach) ** .7 * .9
        out[i] = s / rays
    return out


def vertex_normals(P, q, same=None):
    """Smooth normals, area weighted. same: index of the vertex that shares the place."""
    n = np.zeros_like(P)
    c = np.cross(P[q[:, 2]] - P[q[:, 0]], P[q[:, 3]] - P[q[:, 1]])
    k = q if same is None else same[q]
    for i in range(4):
        np.add.at(n, k[:, i], c)
    n = n if same is None else n[same]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def corners(f, uv):
    """Quads with UV per corner to vertices with one UV each."""
    key = np.concatenate([f.reshape(-1, 1), np.round(uv.reshape(-1, 2) * 65535)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return f.reshape(-1)[first], uv.reshape(-1, 2)[first], inv.reshape(-1, 4)


def build(width=2048):
    a = Arm()
    g, sl = Glove(a), Sleeve(a)
    height, cut = width, int(round(width * SPLIT))
    col, rel, mask = np.zeros((height, width, 3)), np.zeros((height, width, 3)), np.zeros((height, width, 3))
    full = np.zeros((height, width), bool)

    # -- glove: the mesh carries the coarse part of the relief, the texture all of it.
    hv, _ = g.relief(g.v, g.side, g.link)
    P = g.v + g.n * (hv * MM)[:, None]
    N = normals(P, g.f)
    N = np.where(((N * g.n).sum(1) < 0)[:, None], -N, N)
    uv = g.uv * [1, 1]
    uv = np.stack([uv[..., 0], (1 - uv[..., 1]) * SPLIT * .996], -1)
    tri = np.concatenate([g.f[:, [0, 1, 2]], g.f[:, [0, 2, 3]]])
    tuv = np.concatenate([uv[:, [0, 1, 2]], uv[:, [0, 2, 3]]])
    r, c, t, w = raster(tuv, width, height)
    full[r, c] = True
    it = lambda x: (x[tri[t]] * w.reshape(-1, 3, *[1] * (x.ndim - 1))).sum(1)
    P0, N0, G = it(g.v), it(g.n), it(N)
    N0, G = (x / np.linalg.norm(x, axis=1, keepdims=True) for x in (N0, G))
    side, lk = it(g.side), g.link[tri[t][np.arange(len(t)), w.argmax(1)]]
    h, m = g.relief(P0, side, lk)
    img = np.zeros((height, width))
    img[r, c] = h * MM
    du, dv = slope(img, full)
    e1, e2 = g.v[tri[:, 1]] - g.v[tri[:, 0]], g.v[tri[:, 2]] - g.v[tri[:, 0]]
    q1, q2 = (tuv[:, 1] - tuv[:, 0]) * [width, height], (tuv[:, 2] - tuv[:, 0]) * [width, height]
    det = q1[:, 0] * q2[:, 1] - q1[:, 1] * q2[:, 0]
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)
    Tu = (e1 * q2[:, 1:2] - e2 * q1[:, 1:2]) / det[:, None]
    Tv = (e2 * q1[:, 0:1] - e1 * q2[:, 0:1]) / det[:, None]
    n = tilt(N0, Tu[t], Tv[t], du[r, c], dv[r, c])
    xy = tangent(n, G, Tu[t], Tv[t])
    lap = gaussian_filter(np.where(full, img, 0), width / 340) / np.maximum(gaussian_filter(full.astype(float), width / 340), 1e-3)
    cav = (img - lap)[r, c] / MM
    co, ro, cloth = g.paint(P0, h, m)
    ao = occlusion(P, N, g.f)
    col[r, c] = co
    rel[r, c] = np.column_stack([xy * .5 + .5, ro])
    mask[r, c] = np.column_stack([0 * ro, np.clip(it(ao) * (1 + np.clip(cav * .45, -.55, .06)), 0, 1), cloth])

    # -- sleeve: every point of the texture belongs to one point of the simulated cloth.
    x = (np.arange(width) + .5) / width
    y = (np.arange(cut, height) + .5) / height
    ii = (x - .004) / .955 * (sl.n - 1)
    jj = (y - SPLIT - .004) / (1 - SPLIT - .008)
    I, J = np.meshgrid(ii, jj * sl.m)
    I = np.clip(I, 0, sl.n - 1)
    Q = sl.at(I, J)
    # The mesh of the client in full detail and its normals, for the difference to the cloth.
    gp, guv, gq, gs, ring = sl.grid(*GRID[0])
    same = np.arange(len(gp))
    same = np.where(same % ring == ring - 1, same - ring + 1, same)
    gn = vertex_normals(gp, gq, same)
    c0 = np.repeat(gp.reshape(-1, ring, 3)[:, :-1].mean(1), ring, 0)
    if ((gp - c0) * gn).sum() < 0:
        gn, gq = -gn, gq[:, ::-1]
    tr = np.concatenate([gq[:, [0, 1, 2]], gq[:, [0, 2, 3]]])
    # Without the seam between the inside and the outside of the cuff, which has no area.
    tr = tr[np.linalg.norm(np.cross(gp[tr[:, 1]] - gp[tr[:, 0]], gp[tr[:, 2]] - gp[tr[:, 0]]), axis=1) > 1e-12]
    r, c, t, w = raster(guv[tr], width, height)
    k = r >= cut
    r, c, t, w = r[k], c[k], t[k], w[k]
    G = (gn[tr[t]] * w[..., None]).sum(1)
    G /= np.linalg.norm(G, axis=1, keepdims=True)
    px, py = (ii[1] - ii[0]), (jj[1] - jj[0]) * sl.m
    Tu = (sl.at(I + .25, J) - sl.at(I - .25, J)) / .5 * px
    Tv = (sl.at(I, J + .25) - sl.at(I, J - .25)) / .5 * py
    flat = np.linalg.norm(Tu, axis=2) < 1e-9
    Tu[flat] = np.roll(Tu, 6, 1)[flat]
    ns = np.cross(Tu, Tv)
    ns /= np.maximum(np.linalg.norm(ns, axis=2, keepdims=True), 1e-15)
    ns = np.where((ns[r - cut, c] * G).sum() < 0, -ns, ns)
    S = np.interp(I, np.arange(sl.n), sl.s)
    jn = (J / sl.m) % 1
    h, m = sl.relief(Q.reshape(-1, 3), S.ravel(), jn.ravel())
    H2 = h.reshape(S.shape) * MM
    ok = np.ones_like(H2, bool)
    du, dv = slope(H2, ok)
    dv[0] = dv[1]
    dv[-1] = dv[-2]
    ns = tilt(ns, Tu, Tv, du, dv)
    # Depth of the folds: distance to the smoothed cloth.
    far = np.linalg.norm(Q - sl.C[np.clip(np.round(I).astype(int), 0, sl.n - 1)], axis=2)
    fold = (far - gaussian_filter(far, (width / 90, width / 70), mode=('wrap', 'nearest'))) / MM
    small = (H2 - gaussian_filter(H2, width / 300)) / MM
    cav = np.clip(fold / 2.6, -1, 1) * .8 + np.clip(small, -1, 1) * .4
    co, ro, cloth = sl.paint(Q.reshape(-1, 3), S.ravel(), jn.ravel(), h, cav.ravel(), m)
    ao = np.clip(.88 + .30 * np.clip(cav, -1.6, .4), .25, 1)
    full[r, c] = True
    xy = tangent(ns[r - cut, c], G, Tu[r - cut, c], Tv[r - cut, c])
    col[r, c] = co.reshape(*S.shape, 3)[r - cut, c]
    rel[r, c] = np.column_stack([np.clip(xy, -.97, .97) * .5 + .5, ro.reshape(S.shape)[r - cut, c]])
    # Lid at the shoulder and the inside of the cuff are plain and dark.
    dark = (c + .5) / width
    ao = np.where(dark > .989, .22, ao[r - cut, c])
    mask[r, c] = np.column_stack([0 * ao, ao, cloth.reshape(S.shape)[r - cut, c]])
    bad = dark > .960
    rel[r[bad], c[bad], :2] = .5

    imgs = dict(c=srgb(spread(col, full)), n=spread(rel, full), m=spread(mask, full))
    for k, im in imgs.items():
        Image.fromarray((np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/arms_{k}.png')

    # -- meshes
    lods = []
    nlow = g.lf.max() + 1
    for lod in (0, 1):
        f, fu = (g.f, uv) if lod == 0 else (g.lf, np.stack([g.luv[..., 0], (1 - g.luv[..., 1]) * SPLIT * .996], -1))
        vi, vu, q = corners(f, fu)
        gw = np.zeros((len(g.v), len(BONES) + 2))
        gw[:, :len(BONES)] = g.w
        sp, su, sq, ss, ring = sl.grid(*GRID[lod])
        same = np.arange(len(sp))
        same = np.where(same % ring == ring - 1, same - ring + 1, same)
        sn = vertex_normals(sp, sq, same)
        c0 = np.repeat(sp.reshape(-1, ring, 3)[:, :-1].mean(1), ring, 0)
        if ((sp - c0) * sn).sum() < 0:
            sn, sq = -sn, sq[:, ::-1]
        nn = N[vi]
        q = q if np.einsum('ij,ij->', np.cross(P[vi][q[:, 1]] - P[vi][q[:, 0]], P[vi][q[:, 2]] - P[vi][q[:, 0]]), nn[q[:, 0]]) > 0 else q[:, ::-1]
        PP, NN, UU = np.concatenate([P[vi], sp]), np.concatenate([nn, sn]), np.concatenate([vu, su])
        WW = np.concatenate([gw[vi], sl.weights(ss)])
        QQ = np.concatenate([q, sq + len(vi)])
        lods.append(dict(p=PP, n=NN, u=UU, w=WW, q=QQ, glove=len(vi), rings=len(sp) // ring, ring=ring))
    return a, sl, lods, nlow


GRID = [(54, 40), (26, 22)]
LID = 5


def top4(w):
    """Four strongest bones, weights in 1/255 that add up to 255."""
    j = np.argsort(-w, 1)[:, :4]
    x = np.take_along_axis(w, j, 1)
    x = x / x.sum(1, keepdims=True) * 255
    k = np.floor(x)
    for _ in range(4):
        need = 255 - k.sum(1)
        i = np.argmax(x - k, 1)
        k[np.arange(len(k)), i] += need > 0
    j = np.where(k > 0, j, 0)
    return j.astype(np.uint8), k.astype(np.uint8)


def export(a, sl, lods):
    out, meta = {}, {}
    for i, l in enumerate(lods):
        p = l['p']
        lo, hi = p.min(0), p.max(0)
        c, s = (lo + hi) / 2, float((hi - lo).max() / 2)
        j, w = top4(l['w'])
        q = l['q']
        t = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        A, B, C = (p[t[:, k]] for k in range(3))
        t = t[np.linalg.norm(np.cross(B - A, C - A), axis=1) > 1e-12]
        out |= {f'{i}_p': np.hstack([np.round((p - c) / s * 32767), np.zeros((len(p), 1))]).astype('<i2').ravel(), f'{i}_n': np.hstack([np.round(l['n'] * 127), np.zeros((len(p), 1))]).astype('i1').ravel(),
                f'{i}_u': np.round(np.clip(l['u'], 0, 1) * 65535).astype('<u2').ravel(), f'{i}_j': j.ravel(), f'{i}_w': w.ravel(), f'{i}_i': t.astype('<u2').ravel()}
        meta[str(i)] = dict(c=[round(float(x), 7) for x in c], s=round(s, 7), tris=len(t), verts=len(p), glove=l['glove'], rings=l['rings'], ring=l['ring'])
    r = lambda v: [round(float(x), 6) for x in v]
    rig = dict(names=NAMES + ['elbow', 'mid'], parent=PARENT + [IX['upper'], IX['fore']], head=[r(x) for x in a.head] + [r(a.head[IX['fore']]), r((a.head[IX['fore']] + a.head[IX['hand']]) / 2)],
               d=r(a.d), s=r(a.s), n=r(a.n), upper=round(float(np.linalg.norm(a.head[1] - a.head[0])), 6), fore=round(float(np.linalg.norm(a.head[3] - a.head[1])), 6), height=round(float(a.height), 4), end=round(sl.end, 4))
    container(f'{DST}/arms.bin', out, dict(lods=meta, rig=rig))
    size = os.path.getsize(f'{DST}/arms.bin')
    for k, q in (('c', 68), ('n', 72), ('m', 62)):
        im = Image.open(f'{OUT}/arms_{k}.png').convert('RGB')
        for sfx, w in (('', 2048), ('_s', 1024)):
            w = w // 2 if k == 'm' else w
            t = im if im.size[0] == w else im.resize((w, w), Image.LANCZOS if im.size[0] < w else Image.BOX)
            b = avif(t, q, '4:4:4' if k != 'c' else '4:2:0')
            open(f'{DST}/arms_{k}{sfx}.avif', 'wb').write(b)
            size += len(b)
    print('arms', {k: (v['verts'], v['tris']) for k, v in meta.items()}, size // 1024, 'KB', json.dumps({k: v for k, v in rig.items() if k in ('upper', 'fore', 'height')}))


if __name__ == '__main__':
    import pickle, time
    t = time.time()
    a, sl, lods, _ = build(int(sys.argv[1]) if len(sys.argv) > 1 else 2048)
    pickle.dump(lods, open(f'{HERE}/.cache/out/arms_lods.pkl', 'wb'))
    print('built in', round(time.time() - t, 1), 's')
    export(a, sl, lods)
