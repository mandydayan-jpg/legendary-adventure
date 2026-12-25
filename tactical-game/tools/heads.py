"""Skin of the fighters: four heads with eyes, brows, stubble and short hair, and the bare hand, as one set with one picture.
The skin comes from the pictures of the body model (CC0), everything else is painted here.
usage: python heads.py [picture width] -> .cache/out/people/skin_{c,n,m}.png and skin.pkl"""
import pickle
import sys
import time
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
import atlas
import equip as Q
import human as H
import people as W
from arms import vertex_normals
from body import IX, NAMES, SKIN
from dress import OUT
from faces import FACES, T as SKINS, head, proxy
from texel import fbm, linear, noise, step

B = W.B
MM = .001
line = W.line
# Middle of the skull, about which the angles of hair and beard are measured.
MID = np.array([0, 1.66, -.050])
HAIR = {'A': (0x17120e, .0045), 'B': (0x211d1a, .0038), 'C': (0x100d0b, .0055), 'D': (0x2b2826, .0035)}
SHIRT = linear(0x3a3b33)


def picture(name):
    """Skin picture in linear light, and its fine detail."""
    im = np.asarray(Image.open(f'{SKINS}{name}.jpg').convert('RGB')) / 255.
    im = np.where(im <= .04045, im / 12.92, ((im + .055) / 1.055) ** 2.4)
    l = im @ [.3, .6, .1]
    return np.stack([gaussian_filter(im[..., k], .7) for k in range(3)], -1), gaussian_filter(l, .8) - gaussian_filter(l, 7)


def sample(im, uv):
    q = [uv[:, 1] * im.shape[0] - .5, uv[:, 0] * im.shape[1] - .5]
    if im.ndim == 2:
        return map_coordinates(im, q, order=1, mode='nearest')
    return np.stack([map_coordinates(im[..., k], q, order=1, mode='nearest') for k in range(im.shape[2])], -1)


def angle(P):
    """Degrees from the front, the same on both sides."""
    return np.degrees(np.abs(np.arctan2(P[:, 0], -(P[:, 2] - MID[2]))))


def hair(P):
    """Share of hair: above the hair line, which runs over the forehead, round the ears and across the neck."""
    d = P[:, 1] - Q.HAIR_LINE(np.radians(angle(P))) + .0035 * noise(P, .007, 51) + .002 * noise(P, .0025, 53)
    return step(-.0035, .0045, d)


def beard(P):
    """Share of stubble: upper lip, chin, jaw up to the ears and down to the throat."""
    a, y = angle(P), P[:, 1]
    front = -P[:, 2]
    top = np.interp(a, [0, 14, 24, 34, 48, 62, 76, 84, 90], [1.6295, 1.629, 1.622, 1.618, 1.630, 1.648, 1.690, 1.705, 1.60])
    low = np.interp(a, [0, 25, 60, 85, 100], [1.553, 1.553, 1.575, 1.600, 1.640])
    k = step(.004, -.006, y - top - .003 * noise(P, .006, 55)) * step(-.010, .008, y - low + .004 * noise(P, .008, 57))
    # Not on the lips and in the corners beside them.
    lip = np.hypot(P[:, 0] / .030, (y - 1.6145) / .0085)
    return k * step(.80, 1.25, lip) * step(.02, .06, front - np.interp(y, [1.55, 1.60], [-.06, 0])) * step(97, 86, a)


def flesh(S):
    """Relief in millimetres, stitches, colour, roughness, share of cloth and dust."""
    P, N, it = S['P'], S['N'], S['item']
    n = len(P)
    uv = S['src']
    im, fine = it.im
    c = sample(im, uv)
    f = sample(fine, uv)
    z = np.zeros(n)
    none = np.zeros(n)
    if S['kind'] == 'eye':
        # White of the eye darker and redder towards the lids, clear cornea.
        c = c * np.array([.80, .74, .70])
        return z, none, c, np.full(n, .10), none, none
    tone = np.array(it.tone)
    c = c * tone
    # Pores and wrinkles are darker in the picture: they lie deeper.
    z += np.clip(f / np.maximum(c @ [.3, .6, .1], .05), -.4, .4) * .42
    big, mid = fbm(P, .035, 3, 61), fbm(P, .012, 3, 63)
    c = c * (1 + .05 * big + .04 * mid)[:, None]
    ro = .54 + .05 * mid
    if S['name'] == 'hand':
        d = np.clip(.10 + .45 * step(.1, .8, fbm(P, .03, 3, 65)), 0, 1)
        return z, none, c, ro + .06, none, d * .5
    a, y = angle(P), P[:, 1]
    # Forehead, nose and cheekbones shine a little, sunburn on them.
    zone = np.exp(-(P[:, 0] / .022) ** 2) * step(1.60, 1.64, y) * step(80, 40, a)
    ro -= .09 * zone
    sun = step(1.60, 1.66, y) * step(1.76, 1.70, y) * step(75, 30, a) * (.6 + .4 * zone)
    c = c * (1 + sun[:, None] * [.05, -.03, -.05])
    # Brows, seen through their cards.
    if it.brow is not None:
        t, card, pic = it.brow
        on = np.nonzero((np.abs(P[:, 0]) < .075) & (y > 1.672) & (y < 1.745) & (a < 80))[0]
        A = np.zeros(n)
        for i in on:
            p, m = Vector(P[i] - N[i] * .002), Vector(N[i])
            h, _, k, _ = t.ray_cast(p, m, .012)
            if h is None:
                continue
            corner, u = card[k]
            A[i] = tex(pic, bary(np.array(h), corner) @ u)
        A = np.clip(A * 1.15, 0, 1)
        dark = linear(it.hair[0])
        c = c * (1 - A[:, None] * .92) + dark * (.8 + .5 * noise(P, .0009, 67)[:, None]) * A[:, None] * .92
        z += A * (.35 + .25 * noise(P * [1, .4, 1], .0011, 69))
        ro = ro + .14 * A
    # Stubble: single hairs, denser in the middle of the patch.
    k = beard(P) * it.beard
    speck = noise(P, .00075, 71) * .6 + noise(P, .0016, 73) * .4
    s = np.clip(k * (.50 + .55 * speck), 0, .92)
    c = c * (1 - s)[:, None] + linear(it.hair[0]) * 1.15 * s[:, None]
    z += k * (.10 + .22 * speck)
    ro = ro + .10 * k
    # Hair, combed down from the crown: strands of different brightness.
    m = hair(P)
    q = (P - MID) @ np.diag([1, .22, 1])
    strand = noise(q, .0011, 75) * .6 + noise(q, .0024, 77) * .4
    grey = {'B': .16, 'D': .30}.get(it.face, 0) * step(60, 95, a) * step(1.74, 1.69, y)
    hc = linear(it.hair[0]) * (1 + .55 * strand)[:, None] * (1 - grey[:, None]) + .22 * grey[:, None] * (1 + .3 * strand)[:, None]
    edge = np.clip(m * 1.15 - .15 * (.5 + .5 * speck), 0, 1)
    c = c * (1 - edge)[:, None] + hc * edge[:, None]
    z += edge * (.55 * strand + .25 * mid)
    ro = ro * (1 - edge) + (.62 + .10 * strand) * edge
    # Undershirt in the opening of the collar.
    t = step(.002, -.002, y - (1.4830 + .010 * np.cos(np.radians(a))) - .001 * noise(P, .004, 79))
    c = c * (1 - t)[:, None] + SHIRT * (1 + .12 * mid)[:, None] * t[:, None]
    z = z * (1 - t) + t * (.6 + .3 * mid)
    ro = ro * (1 - t) + .92 * t
    d = np.clip(.06 + .30 * step(.0, .8, fbm(P, .04, 3, 81)), 0, 1) * (1 - m * .5)
    return z, none, c, ro, t, d


def bary(p, q):
    a, b, c = q
    u, v, w = b - a, c - a, p - a
    d00, d01, d11, d20, d21 = u @ u, u @ v, v @ v, w @ u, w @ v
    k = d00 * d11 - d01 * d01
    s, t = (d11 * d20 - d01 * d21) / k, (d00 * d21 - d01 * d20) / k
    return np.array([1 - s - t, s, t])


def tex(pic, u):
    """How dense the hair of the brow is there."""
    h, w = pic.shape[:2]
    return pic[np.clip(int(u[1] * h), 0, h - 1), np.clip(int(u[0] * w), 0, w - 1), 3]


def heads():
    fv, fu, uvs = H.faces()
    uvs = uvs * [1, -1] + [0, 1]
    ok = (fv < SKIN).all(1)
    fv, fu = fv[ok], fu[ok]
    mid = B.P[fv].mean(1)
    fv, fu = fv[m := (mid[:, 1] > 1.425) & (np.abs(mid[:, 0]) < .125)], fu[m]
    items, P4 = [], []
    pics = {}
    for n, spec in FACES.items():
        P = head(B, spec)
        P4.append(P)
        ids, f = np.unique(fv, return_inverse=True)
        f = f.reshape(-1, 4)
        v = P[ids]
        # Short hair stands off the skull.
        nn = vertex_normals(v, f)
        v = v + nn * (hair(v) * HAIR[n][1])[:, None]
        uv = uvs[fu]
        it = atlas.Item('head', v, f, uv, 'skin', 0, f'FACE_{n}', None, B.W[ids], key=f'head{n}', scale=True, dense=1.0)
        it.corner, it.face, it.tone, it.beard, it.hair = dict(src=uv), n, spec['tone'], spec['beard'], HAIR[n]
        it.im = pics.setdefault(spec['skin'], picture(spec['skin']))
        # Brows as cards with a picture that knows where there is no hair.
        bv, bf, buv, _ = proxy(P, B, 'eyebrows_' + spec['brow'])
        q = [((0, 1, 2), (0, 2, 3))[k] for k in (0, 1)]
        T = [(bv[g[list(k)]], u[list(k)]) for g, u in zip(bf, buv) for k in q]
        t = BVHTree.FromPolygons(np.concatenate([a for a, _ in T]).tolist(), np.arange(len(T) * 3).reshape(-1, 3).tolist())
        it.brow = t, T, np.asarray(Image.open(f'{SKINS}eyebrows_{spec["brow"]}.png').convert('RGBA')) / 255.
        items.append(it)
        ev, ef, euv, _ = proxy(P, B, 'eyes_low-poly')
        e = atlas.Item('eye', ev, ef, euv, 'eye', 0, f'FACE_{n}', None, np.eye(len(NAMES))[np.full(len(ev), IX['head'])], key='eye' + spec['eyes'], scale=True)
        e.corner, e.im, e.hidden = dict(src=euv), pics.setdefault('eye' + spec['eyes'], eye(spec['eyes'])), None
        items.append(e)
    return items, P4


def eye(name):
    im = np.asarray(Image.open(f'{SKINS}eyes_{name}.png').convert('RGB')) / 255.
    im = np.where(im <= .04045, im / 12.92, ((im + .055) / 1.055) ** 2.4)
    return im, np.zeros(im.shape[:2])


def hand():
    """Left hand with the wrist, on the bones of the arm. It keeps the axes of arms.py."""
    from rig import IX as AX
    from rig import Arm
    a = Arm()
    fv, fu, uvs = H.faces()
    uvs = uvs * [1, -1] + [0, 1]
    P = a.P[:SKIN]
    w, e = a.head[AX['hand']], a.head[AX['fore']]
    back = (P - w) @ H.unit(e - w)
    keep = (a.share > .5) & (back < .125)
    ok = (fv < SKIN).all(1)
    fv, fu = fv[ok], fu[ok]
    ok = keep[fv].all(1)
    fv, fu = fv[ok], fu[ok]
    ids, f = np.unique(fv, return_inverse=True)
    uv = uvs[fu]
    it = atlas.Item('hand', P[ids], f.reshape(-1, 4), uv, 'skin', W.SLOT['HEAD'], 'HAND', None, a.weight[ids], key='hand', scale=True)
    it.corner, it.tone, it.im = dict(src=uv), (1, 1, 1), picture('skin_young_caucasian_male')
    return it


def main(size=2048):
    t = time.time()
    items, P4 = heads()
    h = hand()
    # Parts of the body model that nobody sees: inside of the mouth and behind the eyes.
    full = [i for i in items if i.name == 'head']
    for i in full:
        W.shade([i], [], .10, 24, 100000)
        d = i.lab
        # Red in the picture of the body model: gums and throat.
        red = lambda k: np.median((lambda c: c[:, 0] / np.maximum(c[:, 1], 1e-3))(sample(i.im[0], i.corner['src'][d == k].reshape(-1, 2))))
        dark = {k for k in range(d.max() + 1) if i.ao[i.f[d == k]].mean() < .30 or red(k) > 4.5}
        print('  islands', [(int((d == k).sum()), round(float(i.ao[i.f[d == k]].mean()), 2), round(float(red(k)), 1)) for k in range(d.max() + 1)], 'left out', dark, flush=True)
        keep = ~np.isin(d, list(dark))
        ids, f = np.unique(i.f[keep], return_inverse=True)
        i.v, i.n, i.w, i.ao = i.v[ids], i.n[ids], i.w[ids], i.ao[ids]
        i.f, i.uv, i.corner = f.reshape(-1, 4), i.uv[keep], dict(src=i.corner['src'][keep])
        i.lab = atlas.labels(i.f, i.uv)
    both = items + [h]
    atlas.lay(both, size, size)
    places = [atlas.place(i, i.uv, i.lab, size, size) for i in both]
    print('  assembled', round(time.time() - t, 1), 's', flush=True)
    # What the covers hide.
    fh = B.faces[(B.P[B.faces][:, :, 1] > 1.42).all(1) & (np.abs(B.P[B.faces][:, :, 0]) < .17).all(1)]
    K = Q.Skull(P4, fh)
    worn = {n: Q.COVERS[n](K) for n in W.COVERS[:5]}
    worn['HELMET'] = [p for p in Q.helmet(None) if p.kind in ('helmet', 'net')]
    for i in full:
        for n, ps in worn.items():
            hid = W.covered(i, ps, W.COVERS.index(n), .06, 0 if n == 'HELMET' else .035, 3 if n == 'HELMET' else 2)
            print('   ', i.part, n, int(hid.sum()), 'of', len(hid), flush=True)
    for a, b in zip(items[::2], items[1::2]):
        W.shade([a, b], [], .12, 40, 100000)
    W.shade([h], [], .10, 40, 100000)
    for i in both:
        W.four(i)
    print('  shaded', round(time.time() - t, 1), 's', flush=True)
    lods = W.meshes(both[:-1], places[:-1])
    hands = W.meshes(both[-1:], places[-1:])
    W.paint(both, places, size, 'skin', look=flesh)
    pickle.dump(dict(heads=lods, hands=hands), open(f'{OUT}/skin.pkl', 'wb'))
    print('skin', round(time.time() - t, 1), 's')


if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 2048)
