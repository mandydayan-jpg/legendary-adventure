"""Smoke and fire of a blast, calculated with a small flow simulation of our own. Nothing in the pictures comes from anywhere else.

    python tools/blast.py burst [N]      a burst on the ground: hot gas that opens, rolls up and turns to smoke
    python tools/blast.py puff [N] [i]   one of three balls of smoke that are torn by their own turbulence
    python tools/blast.py sheet          all pictures on one sheet -> public/assets/fx/smoke_{a,b,c}.avif

Every picture holds, for each pixel: the light it throws back when it is lit from the right, left, above, below, the front and behind
(so the smoke shadows itself under any sun), how much it hides, and how hot it glows. N is the number of cells along one side.
"""
import os
import sys
import time

import numpy as np
from numba import njit, prange
from scipy.fft import dct, dst, idct, idst
from scipy.ndimage import gaussian_filter, zoom

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '.cache', 'out', 'blast')
F4 = np.float32
W4 = {'workers': 4, 'overwrite_x': True}


# ---------------------------------------------------------------- numbers on a grid
@njit(inline='always')
def tri(f, x, y, z):
    a, b, c = f.shape
    x = min(max(x, 0.0), a - 1.001)
    y = min(max(y, 0.0), b - 1.001)
    z = min(max(z, 0.0), c - 1.001)
    i, j, k = int(x), int(y), int(z)
    u, v, w = x - i, y - j, z - k
    p = (f[i, j, k] * (1 - w) + f[i, j, k + 1] * w) * (1 - v) + (f[i, j + 1, k] * (1 - w) + f[i, j + 1, k + 1] * w) * v
    q = (f[i + 1, j, k] * (1 - w) + f[i + 1, j, k + 1] * w) * (1 - v) + (f[i + 1, j + 1, k] * (1 - w) + f[i + 1, j + 1, k + 1] * w) * v
    return p * (1 - u) + q * u


@njit(parallel=True, fastmath=True)
def trace(u, v, w, s, px, py, pz):
    """Where the gas in every cell was (s > 0) or will be (s < 0) one step away."""
    a, b, c = u.shape
    for i in prange(a):
        for j in range(b):
            for k in range(c):
                x, y, z = i - 0.5 * s * u[i, j, k], j - 0.5 * s * v[i, j, k], k - 0.5 * s * w[i, j, k]
                px[i, j, k] = i - s * tri(u, x, y, z)
                py[i, j, k] = j - s * tri(v, x, y, z)
                pz[i, j, k] = k - s * tri(w, x, y, z)


@njit(parallel=True, fastmath=True)
def carry(f, b, r, one, out):
    """Moves a field along, second order, without new peaks. b, r: places from trace, backwards and forwards."""
    n0, n1, n2 = f.shape
    for i in prange(n0):
        for j in range(n1):
            for k in range(n2):
                one[i, j, k] = tri(f, b[0][i, j, k], b[1][i, j, k], b[2][i, j, k])
    for i in prange(n0):
        for j in range(n1):
            for k in range(n2):
                q = one[i, j, k] + 0.5 * (f[i, j, k] - tri(one, r[0][i, j, k], r[1][i, j, k], r[2][i, j, k]))
                x = min(max(b[0][i, j, k], 0.0), n0 - 1.001)
                y = min(max(b[1][i, j, k], 0.0), n1 - 1.001)
                z = min(max(b[2][i, j, k], 0.0), n2 - 1.001)
                l, m, n = int(x), int(y), int(z)
                lo = hi = f[l, m, n]
                for d in range(1, 8):
                    e = f[l + (d & 1), m + ((d >> 1) & 1), n + (d >> 2)]
                    lo = min(lo, e)
                    hi = max(hi, e)
                out[i, j, k] = min(max(q, lo), hi)


@njit(parallel=True, fastmath=True)
def swirl(u, v, w, e, fx, fy, fz, m):
    """Puts back the small eddies that a grid swallows (vorticity confinement). Adds the push to fx, fy, fz."""
    a, b, c = u.shape
    ox, oy, oz = fx.copy(), fy.copy(), fz.copy()
    for i in prange(1, a - 1):
        for j in range(1, b - 1):
            for k in range(1, c - 1):
                x = (w[i, j + 1, k] - w[i, j - 1, k] - v[i, j, k + 1] + v[i, j, k - 1]) * 0.5
                y = (u[i, j, k + 1] - u[i, j, k - 1] - w[i + 1, j, k] + w[i - 1, j, k]) * 0.5
                z = (v[i + 1, j, k] - v[i - 1, j, k] - u[i, j + 1, k] + u[i, j - 1, k]) * 0.5
                ox[i, j, k], oy[i, j, k], oz[i, j, k] = x, y, z
                m[i, j, k] = np.sqrt(x * x + y * y + z * z)
    for i in prange(2, a - 2):
        for j in range(2, b - 2):
            for k in range(2, c - 2):
                x = m[i + 1, j, k] - m[i - 1, j, k]
                y = m[i, j + 1, k] - m[i, j - 1, k]
                z = m[i, j, k + 1] - m[i, j, k - 1]
                l = e / (np.sqrt(x * x + y * y + z * z) + 1e-4)
                fx[i, j, k] += l * (y * oz[i, j, k] - z * oy[i, j, k])
                fy[i, j, k] += l * (z * ox[i, j, k] - x * oz[i, j, k])
                fz[i, j, k] += l * (x * oy[i, j, k] - y * ox[i, j, k])


class Box:
    """Air in a closed box. Velocities are sums of waves that vanish at the walls, so making it keep its volume is exact."""

    def __init__(self, n, dx):
        self.n, self.dx = n, dx
        k = np.pi * np.arange(n, dtype=F4) / (n * dx)
        self.k = [k[:, None, None], k[None, :, None], k[None, None, :]]
        q = self.k[0] ** 2 + self.k[1] ** 2 + self.k[2] ** 2
        q[0, 0, 0] = 1
        self.q = (1 / q).astype(F4)
        self.v = [np.zeros((n, n, n), F4) for _ in range(3)]
        self.tmp = [np.zeros((n, n, n), F4) for _ in range(8)]
        # Winds die down near the walls.
        e = np.minimum(np.arange(n), np.arange(n)[::-1]) / (0.1 * n)
        e = np.clip(e, 0, 1).astype(F4)
        up = np.clip(np.arange(n)[::-1] / (0.1 * n), 0, 1).astype(F4)
        self.edge = (e[:, None, None] * up[None, :, None] * e[None, None, :])

    def waves(self, f, own, back=False):
        for a in range(3):
            f = (idst if back else dst)(f, 2, axis=a, **W4) if a == own else (idct if back else dct)(f, 2, axis=a, **W4)
        return f

    def keep_volume(self, grow):
        """grow: how fast the gas in each cell swells, per second."""
        h = [self.waves(self.v[a].copy(), a) for a in range(3)]
        d = -self.waves(grow.astype(F4), -1)
        n = self.n
        s = [slice(None)] * 3
        for a in range(3):
            hi, lo = list(s), list(s)
            hi[a], lo[a] = slice(1, n), slice(0, n - 1)
            d[tuple(hi)] += self.k[a][tuple(hi) if self.k[a].shape[a] == n else tuple(s)].reshape([-1 if q == a else 1 for q in range(3)]) * h[a][tuple(lo)]
        d *= -self.q
        d[0, 0, 0] = 0
        for a in range(3):
            hi, lo = list(s), list(s)
            hi[a], lo[a] = slice(1, n), slice(0, n - 1)
            h[a][tuple(lo)] += self.k[a].reshape([-1 if q == a else 1 for q in range(3)])[tuple(slice(1, n) if q == a else slice(None) for q in range(3))] * d[tuple(hi)]
            self.v[a] = self.waves(h[a], a, True).astype(F4)

    def step(self, dt, fields, push, grow, eddies):
        n = self.n
        u, v, w = self.v
        t = self.tmp
        s = dt / self.dx
        trace(u, v, w, s, t[0], t[1], t[2])
        trace(u, v, w, -s, t[3], t[4], t[5])
        b, r = (t[0], t[1], t[2]), (t[3], t[4], t[5])
        out = []
        for f in [u, v, w, *fields]:
            o = np.empty((n, n, n), F4)
            carry(f, b, r, t[6], o)
            out.append(o)
        self.v = out[:3]
        force = [p.copy() if isinstance(p, np.ndarray) else np.zeros((n, n, n), F4) for p in push(out[3:])]
        if eddies:
            swirl(*self.v, F4(eddies / self.dx * self.dx), *force, t[6])
        for a in range(3):
            self.v[a] += dt * force[a]
            self.v[a] *= self.edge
        self.keep_volume(grow(out[3:]))
        return out[3:]


def noise(rng, n, cells, octaves=1, fall=0.5):
    """Smooth random field, about -1 to 1."""
    out = np.zeros((n, n, n), F4)
    amp = 1.0
    for o in range(octaves):
        c = int(cells * 2 ** o) + 3
        g = rng.standard_normal((c, c, c)).astype(F4)
        z = zoom(g, n / (c - 3) , order=3, mode='nearest', grid_mode=False)[:n, :n, :n] if (c - 3) < n else rng.standard_normal((n, n, n)).astype(F4)
        if z.shape != (n, n, n):
            z = np.pad(z, [(0, n - q) for q in z.shape], mode='edge')
        out += amp * z
        amp *= fall
    return out / out.std() / 1.6


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- pictures
def picture(smoke, hot, size, thick):
    """smoke: how dense, hot: how hot, both [x right, y up, z towards the viewer]. thick: how much one cell hides at density 1."""
    s = (smoke * thick).astype(F4)

    def lit(axis, flip):
        d = np.flip(s, axis) if flip else s
        t = np.cumsum(d, axis=axis) - d * 0.5
        # Light that is thrown on more than once gets deeper, so the dark sides never turn black.
        q = 0.62 * np.exp(-t) + 0.26 * np.exp(-0.28 * t) + 0.12 * np.exp(-0.07 * t)
        return np.flip(q, axis) if flip else q

    front = np.flip(s, 2)
    t = np.cumsum(front, axis=2)
    seen = np.exp(-(t - front)) * (1 - np.exp(-front))        # share of what reaches the eye that comes from each cell, nearest first
    a = seen.sum(2)
    o = []
    for axis, flip in ((0, True), (0, False), (1, True), (1, False), (2, True), (2, False)):
        o.append((seen * np.flip(lit(axis, flip), 2)).sum(2) / np.maximum(a, 1e-4))
    glow = (np.exp(-(t - front) * 0.55) * np.flip(hot * s, 2)).sum(2)
    img = np.stack([*o, a, 1 - np.exp(-glow * 0.9)], -1).transpose(1, 0, 2)[::-1]
    return img


def write(name, frames, meta):
    os.makedirs(OUT, exist_ok=True)
    np.savez_compressed(os.path.join(OUT, name + '.npz'), frames=np.stack(frames).astype(np.float16), **meta)


# ---------------------------------------------------------------- the burst
BURST_FRAMES = 40
"""Seconds after the flash of each picture: fast at first, then slower and slower."""
BURST_AT = [0.012 + 1.75 * (i / (BURST_FRAMES - 1)) ** 2.1 for i in range(BURST_FRAMES)]


def burst(n):
    side = 7.0                      # metres along one side of the box
    dx = side / n
    b = Box(n, dx)
    rng = np.random.default_rng(11)
    x = (np.arange(n, dtype=F4) + 0.5) * dx - side / 2
    y = (np.arange(n, dtype=F4) + 0.5) * dx
    X, Y, Z = x[:, None, None], y[None, :, None], x[None, None, :]
    lumps = noise(rng, n, 14, 3, 0.6)
    r = np.sqrt(X * X + (Y - 0.18) ** 2 + Z * Z)
    fuel = smooth(0.07, -0.07, r - 0.36 * (1 + 0.5 * lumps)).astype(F4)
    hot = fuel.copy()
    # Lumps of earth and gas that are thrown out ahead of the rest.
    q = np.maximum(r, 0.05)
    jets = np.zeros_like(r)
    for _ in range(44):
        d = rng.standard_normal(3)
        d[1] = abs(d[1]) * 0.9 + 0.12
        d /= np.linalg.norm(d)
        c = (X * d[0] + (Y - 0.18) * d[1] + Z * d[2]) / q
        jets = np.maximum(jets, smooth(0.968, 0.996, c) * rng.uniform(0.3, 1))
    speed = (jets * 48 * smooth(0.08, 0.4, r) * smooth(0.8, 0.5, r)).astype(F4)
    b.v = [(speed * X / q).astype(F4), (speed * (Y - 0.18) / q).astype(F4), (speed * Z / q).astype(F4)]
    stir = [noise(rng, n, 18, 2) * 5 * fuel for _ in range(3)]
    b.v = [v + s for v, s in zip(b.v, stir)]
    fields = [fuel, hot]
    t, k, frames, began = 0.0, 0, [], time.time()
    while k < BURST_FRAMES:
        dt = 1 / 420 if t < 0.09 else 1 / 240 if t < 0.35 else 1 / 120
        dt = min(dt, BURST_AT[k] - t + 1e-6)
        swell = 120 * max(0.0, 1 - t / 0.075)

        def push(f):
            up = 17 * f[1] + 6.5 * np.clip(f[0], 0, 1) * np.exp(-t * 0.8)
            brake = 0.35
            return [-brake * b.v[0], up - brake * b.v[1], -brake * b.v[2]]

        def grow(f):
            return swell * f[0] * f[0]

        fields = b.step(dt, fields, push, grow, (0.06 if t < 0.03 else 0.2) * n / 96)
        f, h = fields
        # The wave over the ground picks up dust.
        wind = np.sqrt(b.v[0][:, 1] ** 2 + b.v[2][:, 1] ** 2)
        lift = np.clip((wind - 2.4) * 0.05, 0, 0.5) * smooth(0.6, 0.0, t)
        for j in range(max(2, n // 40)):
            f[:, j] = np.minimum(1, f[:, j] + lift * dt * 190 * np.clip(0.35 + 0.8 * lumps[:, j], 0, 1))
        # Fire cools by its own light and by the air that it draws in, smoke thins out from its edges.
        h -= dt * (0.9 * h + 5.5 * h ** 3 + 1.1 * (h > 0))
        np.clip(h, 0, 1, out=h)
        f -= dt * (0.04 + 0.16 * t)
        np.clip(f, 0, 1, out=f)
        t += dt
        if t >= BURST_AT[k] - 1e-5:
            half = int(round(2.75 / dx))
            c = n // 2
            tall = int(round(5.5 / dx))
            cut = lambda q: q[c - half:c + half, :tall, c - half:c + half]
            dense = smooth(0.05, 0.8, gaussian_filter(cut(f), 0.55 + 0.5 * t))
            frames.append(picture(dense, cut(h), 256, 22 * dx * lerp(3.2, 1.0, min(1, t / 0.5))))
            print(f'{k:2d}  t {t:.3f} s  fastest {max(np.abs(q).max() for q in b.v):5.1f} m/s  hot {h.max():.2f}  {time.time() - began:.0f} s', flush=True)
            k += 1
    write('burst', frames, {'at': np.array(BURST_AT), 'size': 5.5})


def lerp(a, b, k):
    return a + (b - a) * k


def puff(n, which):
    side = 2.0
    dx = side / n
    b = Box(n, dx)
    rng = np.random.default_rng(100 + which)
    x = (np.arange(n, dtype=F4) + 0.5) * dx - side / 2
    X, Y, Z = x[:, None, None], x[None, :, None], x[None, None, :]
    # Many small balls close together, each with a push of its own.
    f = np.zeros((n, n, n), F4)
    b.v = [np.zeros((n, n, n), F4) for _ in range(3)]
    fine = noise(rng, n, 16, 3, 0.75)
    for i in range(34):
        d = rng.standard_normal(3)
        c = d / np.linalg.norm(d) * 0.4 * rng.uniform(0, 1) ** 0.6
        size = rng.uniform(0.11, 0.21)
        r = np.sqrt((X - c[0]) ** 2 + (Y - c[1]) ** 2 + (Z - c[2]) ** 2)
        one = smooth(0.05, -0.05, r - size * (1 + 0.3 * fine)).astype(F4)
        f = np.maximum(f, one)
        go = c * 1.3 + rng.standard_normal(3) * 0.28
        b.v = [v + one * g for v, g in zip(b.v, go)]
    b.v = [(v + noise(rng, n, 11, 3, 0.8) * 0.62 * (f + 0.1)).astype(F4) for v in b.v]
    b.keep_volume(np.zeros((n, n, n), F4))
    fields = [f]
    t, k, frames, began = 0.0, 0, [], time.time()
    at = [0.22 + 0.17 * i for i in range(8)]
    while k < len(at):
        dt = min(1 / 60, at[k] - t + 1e-6)
        fields = b.step(dt, fields, lambda q: [-0.5 * b.v[0], -0.5 * b.v[1], -0.5 * b.v[2]], lambda q: 0 * q[0], 0.07 * n / 96)
        f = fields[0]
        f -= dt * 0.12
        np.clip(f, 0, 1, out=f)
        t += dt
        if t >= at[k] - 1e-5:
            frames.append(picture(smooth(0.04, 0.95, gaussian_filter(f, 0.5 + 0.4 * k / 7)), np.zeros_like(f), 256, 13 * dx))
            print(f'{k}  t {t:.2f}  {time.time() - began:.0f} s', flush=True)
            k += 1
    write(f'puff{which}', frames, {'at': np.array(at), 'size': side})


# ---------------------------------------------------------------- the sheet
TILES = 8
TILE = 256
DST = os.path.join(HERE, '..', 'public', 'assets', 'fx')


def tile(f, px):
    """One picture at the size of a tile. The light goes on a little outside of the smoke, so that nothing dark seeps in at its rim."""
    big = np.stack([np.clip(zoom(f[..., i].astype(F4), px / f.shape[0], order=3, mode='nearest', grid_mode=True), 0, 1) for i in range(8)], -1)
    a = big[..., 6]
    w = a + 1e-6
    for i in range(6):
        near = gaussian_filter(big[..., i] * w, 5) / np.maximum(gaussian_filter(w, 5), 1e-5)
        wide = gaussian_filter(big[..., i] * w, 24) / np.maximum(gaussian_filter(w, 24), 1e-5)
        k = np.clip(gaussian_filter(w, 5) * 60, 0, 1)
        big[..., i] = lerp(lerp(wide, near, k), big[..., i], np.clip(a * 8, 0, 1))
    return big


def sheet():
    from PIL import Image
    parts = [np.load(os.path.join(OUT, f'{k}.npz'))['frames'] for k in ('burst', 'puff0', 'puff1', 'puff2')]
    every = [f for p in parts for f in p]
    assert len(every) == TILES * TILES, len(every)
    os.makedirs(DST, exist_ok=True)
    for sfx, px in (('', TILE), ('_s', TILE // 2)):
        all_ = np.zeros((TILES * px, TILES * px, 8), F4)
        for i, f in enumerate(every):
            r, c = divmod(i, TILES)
            all_[r * px:(r + 1) * px, c * px:(c + 1) * px] = tile(f, px)
        none = np.zeros_like(all_[..., 0])
        for k, rgb in (('a', all_[..., 0:3]), ('b', all_[..., 3:6]), ('c', np.stack([all_[..., 6], all_[..., 7], none], -1))):
            im = Image.fromarray((np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')
            path = os.path.join(DST, f'smoke_{k}{sfx}.avif')
            im.save(path, quality=80 if k == 'c' else 72, subsampling='4:4:4', speed=4)
            print(f'{os.path.basename(path)}  {im.size[0]} px  {os.path.getsize(path) // 1024} KB')


if __name__ == '__main__':
    what = sys.argv[1]
    if what == 'sheet':
        sheet()
    elif what == 'burst':
        burst(int(sys.argv[2]) if len(sys.argv) > 2 else 96)
    elif what == 'puff':
        puff(int(sys.argv[2]) if len(sys.argv) > 2 else 96, int(sys.argv[3]) if len(sys.argv) > 3 else 0)
