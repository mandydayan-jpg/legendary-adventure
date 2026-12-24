"""Dust for vehicles: python dust.py -> public/assets/cars/dust.avif and dust_s.avif
2.56 m of sheet metal that repeats without a seam. First row of the picture = lower edge.
Red: thickness of a dry film. Green: dried splashes, brighter spots appear first. Blue: thin vertical runs left by water.
All three have details of every size, so that no pattern stands out."""
import os
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

N, SIZE = 1024, 2.56
DST = f'{os.path.dirname(os.path.abspath(__file__))}/../public/assets/cars'
rng = np.random.default_rng(31)


def even(a):
    """Every value occurs equally often."""
    r = np.empty(a.size)
    r[np.argsort(a, axis=None)] = np.linspace(0, 1, a.size)
    return r.reshape(a.shape)


def spectrum(slope, low, high, stretch=(1, 1)):
    k = np.fft.fftfreq(N, 1 / N)
    ky, kx = np.meshgrid(k * stretch[0], k * stretch[1], indexing='ij')
    r = np.hypot(kx, ky)
    w = np.where(r > 0, np.maximum(r, low) ** -slope, 0) * np.exp(-(r / high) ** 2)
    f = np.fft.fft2(rng.normal(size=(N, N))) * w
    return np.fft.ifft2(f).real


def stamp(out, x, y, r, level, tail, lean):
    """One dried drop with a slightly thicker rim, drawn out downwards when it was big."""
    m = SIZE / N
    e = int(np.ceil((r * 1.4 + tail) / m)) + 1
    i, j = int(y / m), int(x / m)
    q = np.arange(-e, e + 1)
    Y, X = np.meshgrid(q * m, q * m, indexing='ij')
    t = np.clip(-Y / max(tail, 1e-6), 0, 1) if tail else 0 * Y
    d = np.hypot(X + lean * Y, np.where(Y < 0, np.minimum(Y + tail, 0), Y)) / (r * (1 - .55 * t))
    k = np.clip((1.12 - d) / .24, 0, 1) * (.80 + .20 * np.clip((d - .45) / .4, 0, 1))
    a, b = (i + q) % N, (j + q) % N
    out[np.ix_(a, b)] = np.maximum(out[np.ix_(a, b)], k * level)


a, b = spectrum(1.5, 5, 330), spectrum(.95, 12, 380)
film = even(a / a.std() * .8 + b / b.std())
g = np.zeros((N, N))
crowd = even(spectrum(1.6, 3, 40))
for _ in range(15000):
    x, y = rng.uniform(0, SIZE, 2)
    c = crowd[int(y / SIZE * N) % N, int(x / SIZE * N) % N]
    r = min(.0145, .0021 * np.exp(rng.normal(0, .62)))
    level = np.clip(rng.uniform(.05, 1) * (.55 + .6 * c) - max(0, r - .004) * 18, .03, 1)
    stamp(g, x, y, max(r, .0016), level, r * rng.uniform(1, 5) if r > .0045 and rng.random() < .6 else 0, rng.normal(0, .08))
g = np.clip(gaussian_filter(g, .7, mode='wrap'), 0, 1)
runs = even(spectrum(.75, 10, 300, (13, 1)))
out = np.stack([film, g, runs], -1)
im = Image.fromarray(np.round(out * 255).astype('u1'))
os.makedirs(DST, exist_ok=True)
im.save(f'{DST}/dust.avif', quality=70, subsampling='4:4:4', speed=4)
im.resize((512, 512), Image.BOX).save(f'{DST}/dust_s.avif', quality=68, subsampling='4:4:4', speed=4)
for f in ('dust', 'dust_s'):
    print(f, os.path.getsize(f'{DST}/{f}.avif') // 1024, 'KB')
im.save(f'{os.path.dirname(os.path.abspath(__file__))}/.cache/out/dust.png')
