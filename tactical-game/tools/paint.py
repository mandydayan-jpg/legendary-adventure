"""Paints the ground (which material where) and the dirt masks in lightmap space.
Writes <cache>/out/splat.png (R asphalt, G sand against dirt, B gravel and debris), <cache>/out/mask.png (R dark: soot, oil, leaks, G pale dust, B puddle depth)
and <cache>/out/drift.png (thin sand along walls, kerbs and things on the ground: R thickness, G and B its slope).
usage: python paint.py [pixels per metre]   or   python paint.py drift   for the sand alone"""
import json, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from geo import OUT, Noise
import scene as S

N = 2048
HALF = S.HALF
SPAN = 2 * HALF


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# Same direction as WIND_DIR in src/shared/terrain.ts.
WIND = (.93969, .34202)
ON_ROOF = ('tank', 'headhouse', 'ac')


def drift(M, wet=None):
    """Sand that the wind leaves in a thin layer: at the foot of walls, against kerbs, around everything that stands on the ground,
    in the lee of houses, and in streaks across the road."""
    g = (np.arange(N) + .5) / N * SPAN - HALF
    X, Z = np.meshgrid(g, g)
    P = np.stack([X, np.zeros_like(X), Z], -1).reshape(-1, 3).astype(np.float32)
    norm = lambda a: (a - a.mean()) / (a.std() + 1e-6)
    n1, n2, n3 = (norm(Noise(k)(P, f, o).reshape(N, N)) for k, f, o in ((21, .35, 4), (22, 1.7, 4), (23, .08, 3)))
    # Long narrow noise that follows the wind.
    along, across = X * WIND[0] + Z * WIND[1], Z * WIND[0] - X * WIND[1]
    Q = np.stack([along * .22, np.zeros_like(X), across * 1.5], -1).reshape(-1, 3).astype(np.float32)
    streak = norm(Noise(24)(Q, 1.0, 4).reshape(N, N))
    dist = lambda r: np.maximum(np.maximum(r['x0'] - X, X - r['x1']), np.maximum(r['z0'] - Z, Z - r['z1']))
    solid, things = np.zeros((N, N), bool), np.zeros((N, N), bool)
    for r in M['buildings'] + M['yardWalls']:
        solid |= dist(r) < 0
    for p in M['props']:
        if p['y'] > .2 or p['k'] in ON_ROOF or p['k'] not in M['PROP_SIZE']:
            continue
        w, _, l = M['PROP_SIZE'][p['k']]
        if p['r'] % 2:
            w, l = l, w
        # Trees and round things take less room than their box.
        w, l = w / 2, l / 2
        ix, iz = int((p['x'] + HALF) / SPAN * N), int((p['z'] + HALF) / SPAN * N)
        a, b = max(1, int(w / SPAN * N)), max(1, int(l / SPAN * N))
        things[max(0, iz - b):iz + b + 1, max(0, ix - a):ix + a + 1] = True
    px = SPAN / N
    wall = nd.distance_transform_edt(~solid) * px
    thing = nd.distance_transform_edt(~things) * px
    road = np.minimum(np.min([dist(s) for s in M['streets'] if s['kind'] == 'asphalt'], 0), dist(M['square']))
    foot = smooth(1.05, .05, wall + .22 * n1 + .1 * n2)
    kerb = smooth(1.35, .1, np.abs(road) + .3 * n1 + .12 * n2) * .92
    around = smooth(.75, .05, thing + .14 * n2 + .1 * n1) * .8
    lee = np.zeros((N, N), np.float32)
    for k in np.arange(.4, 3.01, .4):
        sh = nd.shift((solid | things).astype(np.float32), (k * WIND[1] / px, k * WIND[0] / px), order=1)
        lee = np.maximum(lee, sh * (1 - k / 3.4))
    lee = nd.gaussian_filter(lee, 2) * np.clip(.75 + .3 * n1, 0, 1) * .8
    # Tongues reach from the edges into the road and get thinner.
    tongue = smooth(.35, 1.7, streak + .25 * n3) * smooth(5.0, .4, np.abs(road)) * .62
    tongue = np.maximum(tongue, smooth(1.1, 2.3, streak) * .4)
    d = np.maximum.reduce([foot, kerb, around, lee, tongue])
    # Patchy, never the same band everywhere, and a little more towards the edge of the village.
    out = np.maximum(np.abs(X), np.abs(Z))
    d = d * np.clip(.82 + .16 * n3 + .1 * n2 + .12 * smooth(50, 118, out), .35, 1.12)
    if wet is not None:
        d *= 1 - .85 * smooth(.3, .7, wet)
    d = np.where(solid, nd.maximum_filter(d, 5), d)
    # Inside of open houses only what blows in through the doors, in ruins patches of it.
    for b in M['buildings']:
        if b['kind'] not in ('open', 'shell'):
            continue
        inner = dist(b) < -.34
        fan = np.zeros((N, N), np.float32) if b['kind'] == 'open' else np.clip(.42 + .2 * n1 + .12 * n2, 0, .9)
        for o in b['openings']:
            if o['door'] and o['y0'] < .2:
                fan = np.maximum(fan, smooth(1.9, .15, np.maximum(dist(o), 0) + .3 * n1 + .14 * n2) * .85)
        d = np.where(inner, fan, d)
    d = np.clip(d, 0, 1)
    h = nd.gaussian_filter(d, 1.3)
    gz, gx = np.gradient(h, px)
    im = np.stack([d, .5 - gx * .16, .5 - gz * .16], -1)
    Image.fromarray((np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/drift.png')
    print('drift mean', d[~solid].mean().round(3), 'over half', (d[~solid] > .5).mean().round(3))


def main(density):
    M = json.load(open(f'{OUT}/map.json'))
    g = (np.arange(N) + .5) / N * SPAN - HALF
    X, Z = np.meshgrid(g, g)
    P = np.stack([X, np.zeros_like(X), Z], -1).reshape(-1, 3).astype(np.float32)
    n1 = Noise(3)(P, .22, 4).reshape(N, N)
    n2 = Noise(4)(P, .9, 4).reshape(N, N)
    n3 = Noise(5)(P, .06, 3).reshape(N, N)
    n4 = Noise(6)(P, 3.2, 2).reshape(N, N)
    norm = lambda a: (a - a.mean()) / (a.std() + 1e-6)
    n1, n2, n3, n4 = map(norm, (n1, n2, n3, n4))

    def rect(r, pad=0.0):
        """Signed distance to a rectangle, negative inside."""
        dx = np.maximum(r['x0'] - pad - X, X - r['x1'] - pad)
        dz = np.maximum(r['z0'] - pad - Z, Z - r['z1'] - pad)
        return np.where((dx > 0) & (dz > 0), np.hypot(np.maximum(dx, 0), np.maximum(dz, 0)), np.maximum(dx, dz))
    paved = np.min([rect(s) for s in M['streets'] if s['kind'] == 'asphalt'], 0)
    lanes = np.min([rect(s) for s in M['streets'] if s['kind'] != 'asphalt'], 0)
    square = rect(M['square'])
    street = np.minimum(paved, lanes)
    heap = np.zeros((N, N))
    for ix, iz, h in M['sand']:
        x_, y_ = int(ix * .5 / SPAN * N), int(iz * .5 / SPAN * N)
        heap[y_ - 2:y_ + 4, x_ - 2:x_ + 4] = np.maximum(heap[y_ - 2:y_ + 4, x_ - 2:x_ + 4], h / 1000)
    heap = nd.gaussian_filter(heap, 1.5)
    out = np.maximum(np.abs(X), np.abs(Z))
    solid = np.zeros((N, N), bool)
    shell = np.full((N, N), 99.0)
    for b in M['buildings']:
        d = rect(b)
        solid |= d < 0
        if b['kind'] == 'shell':
            shell = np.minimum(shell, d)
    for w in M['yardWalls']:
        solid |= rect(w) < 0
    wall = nd.distance_transform_edt(~solid) * SPAN / N
    # Asphalt: worn at the edges, with holes; towards the entrances it disappears under sand.
    age = .3 + .5 * smooth(35, 112, out) + .1 * n3
    asphalt = smooth(.25, -.35, np.minimum(paved, square + 1.2) + .28 * n1 + .16 * n2)
    asphalt *= 1 - smooth(1.35 - age, 1.75 - age, n1 * .55 + n2 * .5 + n3 * .35)
    asphalt *= smooth(-.6, .5, wall - .5 + .3 * n2)
    asphalt *= smooth(120, 106, out + 5 * n1 + 6 * n3)
    asphalt *= smooth(.05, .01, heap + .01 * n2)
    # Sand gathers along kerbs, walls and in open lots; lanes and the ways between the houses are packed dirt.
    sand = np.clip(.42 + .26 * n3 + .2 * n1 + .34 * smooth(45, 115, out), 0, 1)
    sand = np.maximum(sand, smooth(1.4, .2, np.abs(paved) + .35 * n2) * .9)
    sand = np.where(lanes < 0, sand * .55, sand)
    sand = np.maximum(sand, smooth(.015, .09, heap + .012 * n2))
    debris = smooth(1.6, .1, wall + .35 * n1 + .25 * n2) * .75
    debris = np.maximum(debris, smooth(2.2, -.5, shell + .7 * n1))
    debris = np.maximum(debris, smooth(1.2, 2.3, n1 * .7 + n2 * .7) * .85)
    debris *= 1 - .75 * smooth(.02, .12, heap)
    debris *= 1 - .45 * smooth(70, 118, out)
    for p in M['props']:
        if p['k'] in ('rubble', 'wreck'):
            d = np.hypot(X - p['x'], Z - p['z'])
            debris = np.maximum(debris, smooth(3.4, .8, d + .5 * n1))
    splat = np.stack([asphalt, sand, debris], -1)
    Image.fromarray((np.clip(splat, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/splat.png')

    # Tyre marks, oil and scorch marks on the ground, then the puddles.
    dark = np.zeros((N, N), np.float32)
    pale = np.zeros((N, N), np.float32)
    rng = np.random.default_rng(77)
    for s in M['streets']:
        w, h = s['x1'] - s['x0'], s['z1'] - s['z0']
        for lane in (-1, 1):
            off = lane * min(w, h) * .22 + rng.uniform(-.3, .3)
            for track in (-.75, .75):
                if h > w:
                    d = np.abs(X - (s['x0'] + s['x1']) / 2 - off - track - .25 * np.sin(Z * .07 + lane) - .1 * n3)
                else:
                    d = np.abs(Z - (s['z0'] + s['z1']) / 2 - off - track - .25 * np.sin(X * .06 + lane) - .1 * n3)
                inside = smooth(.3, -.3, rect(s))
                t = smooth(.17, .05, d) * inside
                dark = np.maximum(dark, t * asphalt * np.clip(.22 + .12 * n1, 0, .5))
                pale = np.maximum(pale, t * (1 - asphalt) * np.clip(.35 + .2 * n2, 0, .8))
    for _ in range(150):
        s = M['streets'][rng.integers(0, 4)]
        x, z, r = rng.uniform(s['x0'] + .6, s['x1'] - .6), rng.uniform(s['z0'], s['z1']), rng.uniform(.12, .55)
        d = np.hypot(X - x, (Z - z) * rng.uniform(.7, 1.4))
        dark = np.maximum(dark, smooth(r, r * .4, d + .12 * n2) * rng.uniform(.3, .65) * asphalt)
    for p in M['props']:
        if p['k'] == 'wreck':
            d = np.hypot(X - p['x'], Z - p['z'])
            dark = np.maximum(dark, smooth(3.9, 1.6, d + .5 * n1 + .2 * n2) * .9)
    for b in M['buildings']:
        if b['kind'] == 'shell':
            dark = np.maximum(dark, smooth(1.5, -2.0, rect(b) + .8 * n1) * .35)
    # Puddles stand in the hollows of streets and lots, away from walls and never under roofs.
    hollow = n1 * .62 + n3 * .55 + n2 * .16
    level = hollow - 1.32 + .34 * asphalt - .25 * smooth(1.0, .2, wall) - .5 * smooth(80, 120, out) - 2 * smooth(.02, .06, heap)
    pud = smooth(-.5, .55, level) * smooth(.15, .7, wall) * (~solid)
    # A leaking pipe near the well keeps a few puddles in dry weather as well.
    for x, z, r in ((-8.6, 7.8, 1.5), (1.8, 26, 2.1), (-1.6, 38.5, 1.6), (12, -21, 1.9)):
        d = np.hypot((X - x) * .8, Z - z)
        pud = np.maximum(pud, smooth(r, r * .35, d + .45 * n1 + .15 * n2) * .999)
    drift(M, pud)
    print('asphalt', asphalt.mean().round(3), 'debris', debris.mean().round(3), 'puddle > .5', (pud > .5).mean().round(4))

    c = np.load(f'{OUT}/city.npz')
    R, gr = c['regions'], int(c['ground'])
    xy, dens, H = S.pack_regions(R, gr, density)
    mask = np.zeros((H, 4096, 3), np.float32)
    x, y = xy[gr]
    k = int(SPAN * dens[gr])
    q = [np.asarray(Image.fromarray(a.astype(np.float32)).resize((k, k), Image.BICUBIC)) for a in (dark, pale, pud)]
    # Region space: s runs east, t runs north (from z = +HALF).
    mask[y + S.PAD:y + S.PAD + k, x + S.PAD:x + S.PAD + k] = np.stack(q, -1)[::-1]
    nz = Noise(9)
    for r, kind, s, t, size, st in c['stains']:
        r = int(r)
        d = dens[r]
        x0, y0 = xy[r]
        w, h = np.ceil(R[r, :2] * d).astype(int) + 1
        reach = {0: size * 1.5, 1: size * 1.2, 2: size}[int(kind)]
        lo = [max(0, int((s - reach) * d)), max(0, int((t - (reach if kind != 1 else size * 3.5)) * d))]
        hi = [min(w, int((s + reach) * d) + 1), min(h, int((t + reach * (2.2 if kind == 0 else 1)) * d) + 1)]
        if hi[0] <= lo[0] or hi[1] <= lo[1]:
            continue
        S_, T_ = np.meshgrid(np.arange(lo[0], hi[0]) / d - s, np.arange(lo[1], hi[1]) / d - t)
        nn = nz(np.stack([S_ + r * 3.7, T_ + s, np.zeros_like(S_)], -1).reshape(-1, 3).astype(np.float32), 1.6, 3).reshape(S_.shape)
        if kind == 0:
            e = np.hypot(S_, np.where(T_ > 0, T_ * .45, T_))
            v = smooth(size * 1.45, size * .25, e + nn * size * .5) * st
            ch = 0
        elif kind == 1:
            e = np.abs(S_) + nn * .12
            v = smooth(size * .7, size * .1, e) * smooth(-size * 3.4, -size * .3, T_) * (T_ < .05) * st * .75
            ch = 0
        else:
            v = smooth(size, size * .3, np.hypot(S_, T_) + nn * size * .4) * st * .7
            ch = 1
        a = mask[y0 + S.PAD + lo[1]:y0 + S.PAD + hi[1], x0 + S.PAD + lo[0]:x0 + S.PAD + hi[0], ch]
        np.maximum(a, v[:a.shape[0], :a.shape[1]], out=a)
    Image.fromarray((np.clip(mask, 0, 1)[::-1] * 255 + .5).astype(np.uint8)).save(f'{OUT}/mask.png')
    p = np.dstack([splat * .7 + .1, ]) * (1 - .7 * dark[..., None]) + pale[..., None] * .2
    p = np.where(pud[..., None] > .5, [.2, .45, .9], p)
    p = np.where(solid[..., None], .05, p)
    Image.fromarray((np.clip(p, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/paint_preview.png')


if __name__ == '__main__':
    if sys.argv[1:] == ['drift']:
        drift(json.load(open(f'{OUT}/map.json')))
    else:
        main(float(sys.argv[1]) if len(sys.argv) > 1 else 11.5)
