"""Turns the scanned surfaces listed in layers.json into equally sized, colour balanced layers.
Writes <cache>/out/layers/<n>_c.png (colour) and <n>_n.png (normal x, normal y, roughness)."""
import json, os, sys
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.environ.get('ASSET_CACHE', f'{HERE}/.cache')
OUT = f'{CACHE}/out/layers'
N = 1024


def load(p, mode='RGB'):
    return np.asarray(Image.open(p).convert(mode).resize((N, N), Image.LANCZOS), np.float32) / 255


def lin(c):
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def glass():
    """Dirty window glass: dust collected in the corners of the panes and wipe marks."""
    rng = np.random.default_rng(5)
    acc = np.zeros((N, N))
    for k in range(1, 7):
        s = 2 ** k
        g = rng.random((s, s * 3))
        im = Image.fromarray((np.tile(g, (3, 3)) * 255).astype(np.uint8)).resize((N * 3, N * 3), Image.BICUBIC)
        acc += np.asarray(im, np.float32)[N:2 * N, N:2 * N] / 255 / s ** .6
    acc = (acc - acc.min()) / (acc.max() - acc.min())
    d = np.clip((acc - .45) * 2.2, 0, 1)
    c = np.array([.018, .021, .022]) * (1 - d[..., None]) + np.array([.17, .15, .12]) * d[..., None]
    return c, np.dstack([np.full((N, N), .5), np.full((N, N), .5), .07 + d * .6])


def run(i, l):
    if not l['src']:
        c, nr = glass()
    else:
        d = f"{CACHE}/ph/tex/{l['src']}"
        c = lin(load(f'{d}/Diffuse.jpg')) ** l.get('gamma', 1)
        ao = load(f'{d}/AO.jpg', 'L')[..., None] if os.path.exists(f'{d}/AO.jpg') else 1
        c = c * (.45 + .55 * ao)
        g = c @ np.array([.2126, .7152, .0722])
        k = l['keep']
        c = c * k + g[..., None] * (c.mean((0, 1)) / g.mean()) * (1 - k) if k else np.repeat(g[..., None], 3, 2)
        c = c / c.mean((0, 1)) * np.array(l['avg'])
        n = load(f'{d}/nor_gl.jpg')
        r = load(f'{d}/Rough.jpg', 'L')
        nr = np.dstack([n[..., 0], n[..., 1], np.clip(r, .08, 1)])
    Image.fromarray((srgb(c) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{i}_c.png')
    Image.fromarray((np.clip(nr, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{i}_n.png')
    return f"{i} {l['id']} mean {c.mean((0, 1)).round(3)} rough {nr[..., 2].mean():.2f}"


if __name__ == '__main__':
    from concurrent.futures import ProcessPoolExecutor
    os.makedirs(OUT, exist_ok=True)
    ls = json.load(open(f'{HERE}/layers.json'))['layers']
    with ProcessPoolExecutor(4) as ex:
        for s in ex.map(run, range(len(ls)), ls):
            print(s)
