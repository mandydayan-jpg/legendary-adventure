"""Fine relief of the materials inside a cabin: python grain.py -> public/assets/cars/grain.avif
Four squares of 512 pixels on top of each other that repeat in both directions: leather, woven cloth, plastic with a fine grain, carpet.
Red and green: slope as in a normal map, blue: height, half = the middle."""
import os
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
N = 512
rng = np.random.default_rng(11)
Y, X = np.mgrid[0:N, 0:N].astype(float)


def blur(a, s):
    return ndimage.gaussian_filter(a, s, mode='wrap')


def noise(s):
    a = blur(rng.standard_normal((N, N)), s)
    return a / a.std()


def cells(n, jitter=.42):
    """Distances to the two nearest points of a disturbed grid that repeats."""
    g = (np.stack(np.meshgrid(np.arange(n), np.arange(n)), -1).reshape(-1, 2) + .5 + rng.uniform(-jitter, jitter, (n * n, 2))) * N / n
    p = np.concatenate([g + [i * N, j * N] for i in (-1, 0, 1) for j in (-1, 0, 1)])
    k = np.tile(np.arange(n * n), 9)
    warp = np.stack([X + noise(9) * 2.2, Y + noise(9) * 2.2], -1)
    d, i = cKDTree(p).query(warp.reshape(-1, 2), k=2)
    return d[:, 0].reshape(N, N), d[:, 1].reshape(N, N), k[i[:, 0]].reshape(N, N)


def leather():
    # Pebbles of two sizes with creases between them.
    a, b, k = cells(34)
    h = np.clip((b - a) / 5.0, 0, 1)
    h = h * h * (3 - 2 * h)
    h = h * (.80 + .34 * rng.random(34 * 34)[k])
    a, b, _ = cells(74)
    h = h - .16 * np.exp(-((b - a) / 1.6) ** 2)
    return blur(h, .8) + noise(26) * .035, 5.2


def weave():
    # Two over, two under, every thread twisted from fibres.
    n = 32
    s = N / n
    i, j = np.floor(X / s).astype(int), np.floor(Y / s).astype(int)
    u, v = X / s % 1 - .5, Y / s % 1 - .5
    over = (i + j) % 4 < 2
    r = lambda t: np.sqrt(np.clip(1 - (t / .54) ** 2, 0, 1))
    along = lambda a, b: np.cos(((a + b) % 4 + .5) / 4 * 2 * np.pi)
    warp = r(u) * (.66 + .22 * over) + .05 * np.sin((v * 2.2 + u * 1.7) * 2 * np.pi * 2)
    weft = r(v) * (.66 + .22 * ~over) + .05 * np.sin((u * 2.2 + v * 1.7) * 2 * np.pi * 2)
    h = np.maximum(warp, weft)
    t = np.where(warp > weft, rng.random(n)[i] * .5 + rng.random((n, n))[j, i] * .5, rng.random(n)[j] * .5 + rng.random((n, n))[j, i] * .5)
    return blur(h + (t - .5) * .10, .7) + noise(1.2) * .02, 4.6


def plastic():
    # Fine, soft hammered grain of a moulded part.
    a, b, k = cells(46, .48)
    h = np.clip((b - a) / 7.0, 0, 1)
    h = blur(h * (.75 + .5 * rng.random(46 * 46)[k]), 1.7)
    return h * .8 + noise(1.6) * .035, 3.6


def carpet():
    # Short fibres that lie in all directions.
    h = np.zeros((N, N))
    for _ in range(9000):
        x, y, w = rng.uniform(0, N), rng.uniform(0, N), rng.uniform(0, 2 * np.pi)
        l, c, z = rng.uniform(9, 22), rng.uniform(-.09, .09), rng.uniform(.35, 1)
        t = np.arange(0, l, .7)
        a = w + c * t
        px, py = (x + np.cumsum(np.cos(a)) * .7).astype(int) % N, (y + np.cumsum(np.sin(a)) * .7).astype(int) % N
        h[py, px] = np.maximum(h[py, px], z * np.sin((t + 1) / (l + 1) * np.pi) ** .5)
    return blur(h, .75) + blur(h, 5) * .5, 4.2


def picture(f):
    h, k = f()
    dx, dy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 * k, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2 * k
    l = np.sqrt(dx * dx + dy * dy + 1)
    z = np.clip((h - h.mean()) / (h.std() * 5.0) + .5, 0, 1)
    return np.stack([-dx / l * .5 + .5, -dy / l * .5 + .5, z], -1)


if __name__ == '__main__':
    a = np.concatenate([picture(f) for f in (leather, weave, plastic, carpet)])
    out = f'{HERE}/../public/assets/cars/grain.avif'
    Image.fromarray(np.round(a * 255).astype('u1')).save(out, quality=72, subsampling='4:4:4', speed=4)
    b = np.asarray(Image.open(out)).astype(float) / 255
    print(a.shape, os.path.getsize(out) // 1024, 'KB, mean slope of every square', [round(float(np.hypot(*(q[..., :2] - .5).transpose(2, 0, 1)).mean() * 2), 3) for q in np.split(b, 4)])
