"""Textures calculated point by point on the measured surface instead of being baked from a second, finer mesh: rasterising of UV maps, noise in space,
and normals from a height in metres. The tangent space is the one of frameOf() in src/client/render/glsl.ts, with y pointing up in the image like in the
maps of the weapons."""
import numpy as np
from scipy.ndimage import distance_transform_edt, map_coordinates

_tables = {}


def noise(P, scale, seed=0):
    """Smooth noise in -1..1. scale: size of one bump in metres."""
    if seed not in _tables:
        _tables[seed] = np.random.default_rng(seed).uniform(-1, 1, (48, 48, 48)).astype(np.float32)
    q = P / scale + 7.3 * (seed + 1)
    f = np.floor(q)
    u = q - f
    u = u * u * (3 - 2 * u)
    return map_coordinates(_tables[seed], np.moveaxis(f + u, -1, 0), order=1, mode='grid-wrap')


def fbm(P, scale, octaves=3, seed=0, gain=.5):
    s, a, t = 0, 1.0, 0
    for i in range(octaves):
        s = s + noise(P, scale / 2 ** i, seed + i) * a
        t += a
        a *= gain
    return s / t


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def raster(uv, w, h):
    """uv: triangles x 3 x 2, v = 0 in the first row. Returns pixel rows and columns, triangle and weights of the corners."""
    p = uv * [w, h] - .5
    lo = np.floor(p.min(1)).astype(int)
    hi = np.ceil(p.max(1)).astype(int)
    a, b, c = p[:, 0], p[:, 1], p[:, 2]
    det = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    tri = np.full((h, w), -1, np.int32)
    wt = np.zeros((h, w, 3), np.float32)
    for i in np.nonzero(np.abs(det) > 1e-9)[0]:
        x0, x1, y0, y1 = max(lo[i, 0], 0), min(hi[i, 0], w - 1), max(lo[i, 1], 0), min(hi[i, 1], h - 1)
        if x1 < x0 or y1 < y0:
            continue
        x, y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        g = ((x - a[i, 0]) * (c[i, 1] - a[i, 1]) - (y - a[i, 1]) * (c[i, 0] - a[i, 0])) / det[i]
        k = ((b[i, 0] - a[i, 0]) * (y - a[i, 1]) - (b[i, 1] - a[i, 1]) * (x - a[i, 0])) / det[i]
        # A hair more than the triangle itself, so that no pixel between two of them stays empty.
        e = .02
        m = (g >= -e) & (k >= -e) & (g + k <= 1 + e)
        r, q = y[m], x[m]
        tri[r, q] = i
        wt[r, q] = np.stack([1 - g[m] - k[m], g[m], k[m]], 1)
    r, q = np.nonzero(tri >= 0)
    return r, q, tri[r, q], wt[r, q]


def spread(img, full):
    """Fills everything outside of the islands with the nearest inside."""
    i = distance_transform_edt(~full, return_distances=False, return_indices=True)
    return img[i[0], i[1]]


def slope(h, full):
    """Differences per pixel, one-sided at the border of an island."""
    def d(ax):
        a, b = np.roll(h, -1, ax), np.roll(h, 1, ax)
        fa, fb = np.roll(full, -1, ax), np.roll(full, 1, ax)
        return np.where(fa & fb, (a - b) / 2, np.where(fa, a - h, np.where(fb, h - b, 0)))
    return d(1), d(0)


def tilt(N, Tu, Tv, du, dv):
    """Normal of a surface that is raised by a height with the given differences per pixel. Tu, Tv: way in space per pixel."""
    E, F, G = (Tu * Tu).sum(-1), (Tu * Tv).sum(-1), (Tv * Tv).sum(-1)
    q = np.maximum(E * G - F * F, 1e-24)
    g = Tu * ((du * G - dv * F) / q)[..., None] + Tv * ((dv * E - du * F) / q)[..., None]
    n = N - g
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def tangent(n, G, Tu, Tv):
    """Normal n in the frame that the shader builds from the interpolated normal G and the texture coordinates."""
    # Gradients of u and v on the surface = the columns T and B of the shader up to one common factor.
    c = np.cross(Tu, Tv)
    s = np.sign((c * G).sum(-1, keepdims=True))
    T, B = np.cross(Tv, G) * s, np.cross(G, Tu) * s
    k = 1 / np.sqrt(np.maximum((T * T).sum(-1), (B * B).sum(-1)))[..., None]
    T, B = T * k, B * k
    z = np.maximum((n * G).sum(-1, keepdims=True), .15)
    r = (n - G * z) / z
    a, b, d = (T * T).sum(-1), (T * B).sum(-1), (B * B).sum(-1)
    p, q = (r * T).sum(-1), (r * B).sum(-1)
    det = np.maximum(a * d - b * b, 1e-9)
    x, y = (p * d - q * b) / det, (q * a - p * b) / det
    w = 1 / np.sqrt(1 + x * x + y * y)
    return np.stack([x * w, -y * w], -1)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def linear(hexa):
    c = np.array([(hexa >> 16 & 255), (hexa >> 8 & 255), hexa & 255]) / 255
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
