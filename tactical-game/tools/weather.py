"""Natural dirt on vehicles, painted point by point on the finished mesh: dust that settles from above, mud thrown up by the wheels, water marks that run down
and rust that starts at edges and seams. Every layer fades out softly and over several sizes of noise, so that nothing looks like a stamp.
usage: python weather.py van"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from scipy.spatial import cKDTree
import texel as T
from geo import OUT

DUST = np.float32([.42, .345, .245])
MUD = np.float32([.215, .165, .11])
RUST = np.float32([.29, .125, .052])
RUST_OLD = np.float32([.095, .046, .028])


def edges(pos, idx, angle=32):
    """Points along sharp and open edges of a mesh, one per centimetre."""
    key = np.round(pos * 5000).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    P = pos[first]
    tri = inv[idx]
    tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
    n = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    e = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1)
    f = np.tile(np.arange(len(tri)), 3)
    o = np.lexsort((e[:, 1], e[:, 0]))
    e, f = e[o], f[o]
    same = (e[1:] == e[:-1]).all(1)
    pair = np.nonzero(same)[0]
    flat = np.zeros(len(e), bool)
    ok = (n[f[pair]] * n[f[pair + 1]]).sum(1) > np.cos(np.radians(angle))
    flat[pair[ok]] = flat[pair[ok] + 1] = True
    e = np.unique(e[~flat], axis=0)
    out = []
    for a, b in e:
        k = max(2, int(np.linalg.norm(P[a] - P[b]) / .01) + 1)
        out.append(P[a] + (P[b] - P[a]) * np.linspace(0, 1, k)[:, None])
    return np.concatenate(out)


def runs(P, N, v, seed, reach=.34):
    """Lets something flow down on the four sides: every column carries the strongest value from above, which thins out on its way."""
    out = np.zeros(len(P), np.float32)
    for ax, sg in ((0, 1), (0, -1), (2, 1), (2, -1)):
        m = (N[:, ax] * sg > .55)
        if not m.any():
            continue
        s, y = P[m][:, 2 - ax], P[m][:, 1]
        cs, cy = ((s - s.min()) / .006).astype(int), ((y - y.min()) / .006).astype(int)
        g = np.zeros((cy.max() + 1, cs.max() + 1), np.float32)
        np.maximum.at(g, (cy, cs), v[m])
        # Narrow threads instead of a broad curtain.
        x = np.stack([np.arange(g.shape[1]) * .006 + seed, np.zeros(g.shape[1]), np.full(g.shape[1], ax * 3.1 + sg)], 1).astype(np.float32)
        thread = T.step(-.05, .75, T.fbm(x, .035, 3, seed + 5)) * (.45 + .55 * T.step(-.4, .6, T.fbm(x, .16, 2, seed + 9)))
        fall = np.exp(-.006 / (reach * (.25 + .75 * thread)))
        c = np.zeros(g.shape[1], np.float32)
        r = np.zeros_like(g)
        for i in range(g.shape[0] - 1, -1, -1):
            c = np.maximum(c * fall, g[i] * thread)
            r[i] = c
        out[m] = nd.gaussian_filter(r, (2.0, .7))[cy, cs]
    return out


def weather(name, paints, seed=1, rust=1.0, mud=1.0, wheels=()):
    """paints: tile name -> linear colour of the paint. The tile of `name` must be baked with neutral paint (roughness .42) and without dust."""
    base = np.asarray(Image.open(f'{OUT}/tiles/{name}_raw_c.png'), np.float32) / 255
    base = np.where(base <= .04045, base / 12.92, ((base + .055) / 1.055) ** 2.4)
    rel = np.asarray(Image.open(f'{OUT}/tiles/{name}_raw_n.png'), np.float32) / 255
    h, w = base.shape[:2]
    d = np.load(f'{OUT}/props/{name}_0.npz')
    pos, nor, uv, idx = d['pos'].astype(np.float32), d['nor'].astype(np.float32), d['uv'].astype(np.float32), d['idx'].reshape(-1, 3)
    r, q, t, b = T.raster(np.stack([uv[:, 0], 1 - uv[:, 1]], 1)[idx].astype(np.float64), w, h)
    P = np.einsum('ij,ijk->ik', b, pos[idx[t]]).astype(np.float32)
    N = np.einsum('ij,ijk->ik', b, nor[idx[t]]).astype(np.float32)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
    C, R = base[r, q], rel[r, q, 2]
    neutral = np.float32([.62, .61, .57])
    grey = np.abs(C / (C.max(1, keepdims=True) + 1e-6) - neutral / neutral.max()).max(1)
    paint = T.step(.075, .035, np.abs(R - .42)) * T.step(.16, .08, grey)
    glass = T.step(.2, .12, R) * T.step(.08, .04, C.max(1))
    shade = np.clip((C / neutral).mean(1), 0, 1)
    y = P[:, 1] - pos[:, 1].min()
    up = np.clip(N[:, 1], 0, 1)
    side = 1 - np.abs(N[:, 1])
    # Door gaps and window rubber count as edges as well.
    seam = P[(C.max(1) < .1) & (glass < .1) & (R > .7) & (y > .5)][::6]
    ed = cKDTree(np.concatenate([edges(pos, idx), seam])).query(P, workers=4)[0].astype(np.float32)
    f = lambda s, o, k: T.fbm(P, s, o, seed * 17 + k)
    big, mid, small, fine = f(.9, 3, 1), f(.24, 4, 2), f(.07, 4, 3), f(.018, 3, 4)

    # Rust needs a place to start (edge, seam, sill) and grows outwards in soft patches.
    start = np.exp(-ed / .022) + .55 * np.exp(-ed / .07)
    low = T.step(1.0, .5, y)
    amount = .42 * start + .36 * mid + .28 * small + .10 * fine + .20 * low + .14 * big - .50
    stain = T.step(-.10, .34, amount) * paint * rust
    core = T.step(.14, .44, amount + .10 * fine) * paint * rust
    drip = runs(P, N, core, seed) * paint * side

    # Mud: thick at the sill, thrown up behind the wheels, dissolving upwards over more than half a metre.
    lift = np.zeros(len(P), np.float32)
    for wz in wheels:
        lift = np.maximum(lift, np.exp(-((P[:, 2] - wz) / .42) ** 2) * .20)
    fall_ = y - lift - .13 * mid - .16 * big - .05 * small
    film = T.step(1.45, .5, fall_)
    thick = T.step(.88, .4, fall_ + .05 * fine)
    spray = T.step(.30, .62, f(.012, 2, 6) * .6 + .5 * small) * T.step(1.3, .6, fall_) * .35
    mudk = np.clip(film ** 1.4 * .52 + thick * .40 + spray * film * .5, 0, .93) * mud * (.35 + .65 * np.maximum(side, .3))
    # Dust from above, wiped by wind and rain; water leaves pale lines on the sides.
    settle = up ** 1.5 * np.clip(.42 + .30 * big + .22 * mid + .10 * small, .06, .85)
    haze = (.10 + .07 * big + .05 * mid) * side
    lines = runs(P, N, T.step(.1, .7, small + .4 * mid) * T.step(.05, .0, ed) * .9, seed + 3, .5) * side * .30
    dust = np.clip(settle + haze + lines, 0, .9)

    # Glass: a film that is thicker at the rubber and in the lower corners.
    solid = cKDTree(P[glass < .5]) if (glass < .5).any() else None
    rim = np.zeros(len(P), np.float32)
    g = glass > .5
    if solid is not None and g.any():
        rim[g] = np.exp(-solid.query(P[g], workers=4)[0] / .05)
    dirty = glass * np.clip(.10 + .36 * rim + .10 * mid + .06 * big, .03, .6)

    out = {}
    for tile, colour in paints.items():
        col = np.float32(colour)
        c = C.copy()
        # Sun and years take the colour out of the upper faces.
        chalk = np.clip(.22 * up + .09 * big + .05 * mid, 0, .5)[:, None]
        p = col * (1 + .06 * mid + .05 * big)[:, None]
        p = p * (1 - chalk) + (p.mean(1, keepdims=True) * .55 + .28) * chalk
        c = c * (1 - paint[:, None]) + p * shade[:, None] * paint[:, None]
        rr = R + paint * (.05 * mid + .16 * chalk[:, 0])

        def over(k, v, rough):
            nonlocal c, rr
            k = np.clip(k, 0, 1)
            c = c * (1 - k[:, None]) + (np.float32(v) * (.55 + .45 * shade[:, None])) * k[:, None]
            rr = rr * (1 - k) + rough * k
        # Primer shows as a hair line at worn edges.
        over(np.exp(-ed / .0035) * T.step(-.1, .5, mid + .5 * small) * paint * .35, [.34, .32, .29], .7)
        over(stain * .42 + drip * .40, RUST * 1.25, .8)
        over(core * .88, (RUST * (.95 + .5 * small[:, None])).clip(.02), .92)
        over(core * T.step(.0, .6, small + .5 * fine) * .7, RUST_OLD, .95)
        over(dust * (1 - glass) * (.45 + .55 * np.maximum(paint, .5)), DUST * (1 + .10 * small[:, None]), .95)
        over(mudk * (1 - glass), MUD * (1 - .35 * thick[:, None]) + DUST * .55 * (1 - thick[:, None]), .93)
        over(dirty, DUST * .8, .75)
        im = np.zeros((h, w, 3), np.float32)
        ru = np.full((h, w), .8, np.float32)
        full = np.zeros((h, w), bool)
        im[r, q], ru[r, q], full[r, q] = c, rr, True
        im, ru = T.spread(im, full), T.spread(ru, full)
        im = np.clip(im, 0, 1)
        im = np.where(im <= .0031308, im * 12.92, 1.055 * im ** (1 / 2.4) - .055)
        n = rel.copy()
        n[..., 2] = np.clip(ru, .06, 1)
        Image.fromarray((im * 255 + .5).astype(np.uint8)).save(f'{OUT}/tiles/{tile}_c.png')
        Image.fromarray((n * 255 + .5).astype(np.uint8)).save(f'{OUT}/tiles/{tile}_n.png')
        out[tile] = (stain.mean(), mudk.mean())
    print(name, 'texels', len(P), {k: [round(float(x), 3) for x in v] for k, v in out.items()})


JOBS = {'van': lambda: weather('van', {'van': (.60, .585, .54), 'van_y': (.56, .385, .155)}, 3, wheels=(-1.19, 1.2))}

if __name__ == '__main__':
    for n in sys.argv[1:] or JOBS:
        JOBS[n]()
