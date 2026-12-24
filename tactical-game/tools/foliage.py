"""Plants: renders leaf cards with Blender and builds palms, trees and shrubs from them.
python foliage.py cards   -> <cache>/out/foliage_c.png (colour + coverage)
The meshes are created on import (PLANTS), uv in the unit square of the card atlas."""
import math, os, sys
import numpy as np
from geo import G, OUT, rotm, Noise

# Card rectangles in pixels of the 2048 atlas: x, y, w, h.
S = 2048
CARDS = {'frond': (0, 0, 448, 1536), 'dry': (448, 0, 448, 1536), 'leaf_a': (896, 0, 768, 768), 'leaf_b': (896, 768, 768, 768), 'shrub_a': (1664, 0, 384, 384), 'shrub_b': (1664, 384, 384, 384), 'shrub_c': (1664, 768, 384, 384), 'shrub_d': (1664, 1152, 384, 384), 'grass': (0, 1536, 1024, 512), 'leaf_c': (1024, 1536, 512, 512), 'weed': (1536, 1536, 512, 512)}


def cards():
    import bl
    from bl import bpy, bmesh, Vector, Matrix, Euler, Build, reset, scan, srgb, PH, import_gltf, join
    import random
    from PIL import Image
    atlas = np.zeros((S, S, 4), np.float32)

    def leafmat(name, a, b, rough=.6):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        t = m.node_tree
        n = t.nodes
        p = n['Principled BSDF']
        p.inputs['Roughness'].default_value = rough
        r = n.new('ShaderNodeNewGeometry')
        ob = n.new('ShaderNodeTexNoise')
        ob.inputs['Scale'].default_value = 3
        at = n.new('ShaderNodeAttribute')
        at.attribute_name = 'v'
        mx = n.new('ShaderNodeMix')
        mx.data_type = 'RGBA'
        mx.inputs[6].default_value = (*a, 1)
        mx.inputs[7].default_value = (*b, 1)
        t.links.new(at.outputs['Fac'], mx.inputs[0])
        t.links.new(mx.outputs[2], p.inputs['Base Color'])
        p.inputs['Transmission Weight'].default_value = 0
        return m

    def shoot(obs, w, h, px, center):
        sc = bpy.context.scene
        wd = bpy.data.worlds.new('w')
        sc.world = wd
        wd.use_nodes = True
        wd.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
        wd.node_tree.nodes['Background'].inputs[1].default_value = 1
        cam = bpy.data.cameras.new('c')
        cam.type = 'ORTHO'
        cam.ortho_scale = max(w, h)
        co = bpy.data.objects.new('c', cam)
        sc.collection.objects.link(co)
        sc.camera = co
        co.location = (center[0], -20, center[1])
        co.rotation_euler = (math.pi / 2, 0, 0)
        sc.render.film_transparent = True
        sc.render.resolution_x, sc.render.resolution_y = px
        sc.view_settings.view_transform = 'Raw'
        sc.render.image_settings.file_format = 'OPEN_EXR'
        sc.render.image_settings.color_mode = 'RGBA'
        sc.render.image_settings.color_depth = '16'
        sc.cycles.samples = 48
        sc.cycles.use_denoising = False
        sc.render.filepath = f'{OUT}/card.exr'
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(f'{OUT}/card.exr')
        a = np.empty(px[0] * px[1] * 4, np.float32)
        im.pixels.foreach_get(a)
        return a.reshape(px[1], px[0], 4)[::-1].copy()

    def store(name, a):
        x, y, w, h = CARDS[name]
        al = np.clip(a[..., 3:4], 0, 1)
        c = np.where(al > 1e-3, a[..., :3] / np.maximum(al, 1e-3), 0)
        # Spread colour outside the leaves so that filtering finds no black edge.
        known = (al[..., 0] > .5).astype(np.float32)
        cc = c * known[..., None]
        k = known.copy()
        for r in (1, 2, 4, 8, 16, 32, 64):
            acc, wt = cc.copy(), k.copy()
            for dx, dy in ((r, 0), (-r, 0), (0, r), (0, -r)):
                acc += np.roll(cc, (dy, dx), (0, 1))
                wt += np.roll(k, (dy, dx), (0, 1))
            fill = (k == 0) & (wt > 0)
            cc[fill] = (acc / np.maximum(wt, 1e-6)[..., None])[fill]
            k[fill] = 1
        atlas[y:y + h, x:x + w, :3] = cc
        atlas[y:y + h, x:x + w, 3] = al[..., 0]

    def blades(items, mats):
        """items: list of (points, widths, normal, mat index, shade)."""
        bm = bmesh.new()
        col = bm.verts.layers.float.new('v')
        for pts, ws, nrm, mi, sh in items:
            rows = []
            for i, (p, w) in enumerate(zip(pts, ws)):
                d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
                s = d.cross(nrm).normalized() * w / 2
                q = [bm.verts.new(p - s), bm.verts.new(p + nrm * w * .18), bm.verts.new(p + s)]
                for v in q:
                    v[col] = min(1, max(0, sh + (i / (len(pts) - 1)) ** 2 * .5))
                rows.append(q)
            for a, b in zip(rows, rows[1:]):
                for k in range(2):
                    f = bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
                    f.material_index = mi
                    f.smooth = True
        me = bpy.data.meshes.new('b')
        bm.to_mesh(me)
        bm.free()
        for m in mats:
            me.materials.append(m)
        o = bpy.data.objects.new('b', me)
        bpy.context.scene.collection.objects.link(o)
        return o

    for name, seed, ca, cb in (('frond', 1, srgb(0x5d6b34), srgb(0x9b8e4f)), ('dry', 2, srgb(0x8a6c45), srgb(0xa98c5f))):
        reset()
        rng = random.Random(seed)
        m = leafmat('l', ca, cb)
        stem = leafmat('s', srgb(0x8f8650) if name == 'frond' else srgb(0x7d6243), srgb(0x8f8650), .5)
        it = [([Vector((math.sin(i * .5) * .01, 0, i * .3)) for i in range(11)], [.055 - i * .0047 for i in range(11)], Vector((0, -1, 0)), 1, 0)]
        n = 74 if name == 'frond' else 52
        for i in range(n):
            t = (i + .5) / n
            z = .25 + t * 2.7
            L_ = (.40 * math.sin(math.pi * min(1, .18 + t * .95)) ** .7 + .04) * rng.uniform(.85, 1.08)
            for s in (-1, 1):
                if name == 'dry' and rng.random() < .18:
                    continue
                a = .95 - t * .55 + rng.uniform(-.1, .1)
                dr = rng.uniform(.0, .3) if name == 'frond' else rng.uniform(.25, .9)
                p0 = Vector((s * .015, rng.uniform(-.01, .01), z))
                d = Vector((s * math.sin(a), 0, math.cos(a)))
                pts = [p0 + d * L_ * k / 4 + Vector((0, 0, -dr * L_ * (k / 4) ** 2 * .6)) for k in range(5)]
                it.append((pts, [.026, .034, .03, .02, .003], Vector((rng.uniform(-.4, .4), -1, rng.uniform(-.2, .3))).normalized(), 0, rng.uniform(0, .45)))
        blades(it, [m, stem])
        x, y, w, h = CARDS[name]
        store(name, shoot(None, .9, 3.09, (w, h), (0, 1.52)))

    def cluster(name, seed, ca, cb, leaf, n, spread, droop):
        reset()
        rng = random.Random(seed)
        m = leafmat('l', ca, cb)
        st = leafmat('s', srgb(0x6b5a44), srgb(0x6b5a44))
        it = []
        tw = []
        for k in range(9):
            a = rng.uniform(-1.15, 1.15)
            L_ = rng.uniform(.55, .95)
            o = Vector((0, 0, -.5))
            pts = [o + Vector((math.sin(a) * L_ * t / 5, rng.uniform(-.1, .1), math.cos(a) * L_ * t / 5 - droop * (t / 5) ** 2)) for t in range(6)]
            tw.append(pts)
            it.append((pts, [.018, .015, .012, .009, .006, .003], Vector((0, -1, 0)), 1, 0))
        for i in range(n):
            pts = rng.choice(tw)
            t = rng.uniform(.8, 4.95)
            j = int(t)
            p = pts[j].lerp(pts[j + 1], t - j)
            a = rng.uniform(-math.pi, math.pi) * .75
            d = Vector((math.sin(a), rng.uniform(-.5, .5), math.cos(a))).normalized()
            l_, w_ = leaf[0] * rng.uniform(.7, 1.2), leaf[1] * rng.uniform(.8, 1.2)
            nn = Vector((rng.uniform(-.7, .7), -1, rng.uniform(-.5, .8))).normalized()
            q = [p + d * l_ * k / 4 for k in range(5)]
            it.append((q, [w_ * .25, w_ * .85, w_, w_ * .7, .001], nn, 0, rng.uniform(0, .8)))
        blades(it, [m, st])
        x, y, w, h = CARDS[name]
        store(name, shoot(None, 1.24, 1.24, (w, h), (0, 0)))
    cluster('leaf_a', 5, srgb(0x55612f), srgb(0x8c8f5c), (.10, .032), 620, 1, .12)
    cluster('leaf_b', 6, srgb(0x4d5a2c), srgb(0x7f8650), (.12, .045), 520, 1, .2)
    cluster('leaf_c', 7, srgb(0x7c6f45), srgb(0xa3905f), (.08, .024), 420, 1, .1)

    # Shrubs are photographed from the scanned plants.
    for name, src, ob, sz in (('shrub_a', 'shrub_02', 'shrub_02_a', 0), ('shrub_b', 'shrub_02', 'shrub_02_c', 0), ('shrub_c', 'shrub_02', 'shrub_02_d', 0), ('shrub_d', 'shrub_02', 'shrub_02_b', 0), ('weed', 'shrub_03', 'shrub_03_a', 0)):
        reset()
        obs = import_gltf(f'{PH}/model/{src}/{src}.gltf')
        bpy.context.view_layer.update()
        o = join([q for q in obs if q.type == 'MESH' and q.name == ob], 's')
        for q in obs:
            try:
                if q.type == 'MESH' and q.name != 's':
                    bpy.data.objects.remove(q)
            except ReferenceError:
                pass
        lo, hi = bl.bounds(o)
        d = max(hi[0] - lo[0], hi[2] - lo[2]) * 1.02
        x, y, w, h = CARDS[name]
        store(name, shoot(None, d, d, (w, h), ((lo[0] + hi[0]) / 2, lo[2] + d / 2)))
        print(name, (hi - lo).round(2))
    reset()
    rng = random.Random(9)
    m = leafmat('g', srgb(0x8f7f4a), srgb(0xc0a970))
    it = []
    for i in range(420):
        x = rng.gauss(0, .45)
        L_ = rng.uniform(.25, .85) * max(.25, 1 - abs(x) * .6)
        a = x * .6 + rng.uniform(-.45, .45)
        p = Vector((x * .55, rng.uniform(-.2, .2), 0))
        q = [p + Vector((math.sin(a) * L_ * k / 4 * (1 + k * .15), 0, math.cos(a) * L_ * k / 4 - .05 * k * k / 16 * abs(a) * 3)) for k in range(5)]
        it.append((q, [.012, .011, .009, .006, .001], Vector((rng.uniform(-.5, .5), -1, 0)).normalized(), 0, rng.uniform(0, .6)))
    blades(it, [m])
    x, y, w, h = CARDS['grass']
    store('grass', shoot(None, 2.0, 1.0, (w, h), (0, .5)))
    c = np.clip(atlas[..., :3], 0, 1)
    c = np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)
    Image.fromarray((np.dstack([c, atlas[..., 3]]) * 255 + .5).astype(np.uint8), 'RGBA').save(f'{OUT}/foliage_c.png')
    bg = Image.new('RGB', (S, S), (120, 130, 150))
    im = Image.open(f'{OUT}/foliage_c.png')
    bg.paste(im, (0, 0), im.getchannel('A'))
    bg.resize((1024, 1024)).save(f'{OUT}/foliage_preview.png')


def uvr(name):
    x, y, w, h = CARDS[name]
    p = 3
    return (x + p) / S, 1 - (y + h - p) / S, (x + w - p) / S, 1 - (y + p) / S


def strip(g, pts, widths, side, card, fold=0.0, center=None, tint=(1, 1, 1)):
    """Bent card along pts; the texture's bottom edge is at pts[0]. fold bends the halves downwards."""
    u0, v0, u1, v1 = uvr(card)
    pts = np.asarray(pts, float)
    m = len(pts)
    d = np.gradient(pts, axis=0)
    P, N, U, I = [], [], [], []
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    for i in range(m):
        s = np.asarray(side, float)
        t = d[i] / np.linalg.norm(d[i])
        s = s - t * (s @ t)
        s /= np.linalg.norm(s)
        n = np.cross(s, t)
        if n[1] < 0:
            n = -n
        for k in (-1, 0, 1):
            P.append(pts[i] + s * k * widths[i] / 2 - n * abs(k) * fold * widths[i])
            nn = n + s * k * fold * 1.2
            if center is not None:
                nn = nn * .55 + (P[-1] - center) / (np.linalg.norm(P[-1] - center) + 1e-6)
            N.append(nn / np.linalg.norm(nn))
            U.append((u0 + (u1 - u0) * (k + 1) / 2, v0 + (v1 - v0) * ln[i] / ln[-1]))
    for i in range(m - 1):
        for k in range(2):
            a = i * 3 + k
            I += [[a, a + 1, a + 4], [a, a + 4, a + 3]]
    g.add(P, np.array(N), U, I, 0, tint)


def palm(seed):
    rng = np.random.default_rng(seed)
    w, f = G(), G()
    H = rng.uniform(5.6, 7.4)
    lean = rng.uniform(-.55, .55, 2)
    n = 13
    pts = [(lean[0] * (i / (n - 1)) ** 1.8, H * i / (n - 1), lean[1] * (i / (n - 1)) ** 1.8) for i in range(n)]
    r = [.23 - .07 * i / (n - 1) + (.05 if i == 0 else 0) + (.022 if i % 2 else 0) for i in range(n)]
    w.tube(pts, r, 9, 'bark')
    c = np.array(pts[-1])
    w.lathe([(.16, -.35), (.27, -.05), (.24, .18), (.1, .35), (0, .4)], 9, 'bark', (.75, .72, .6), tuple(c))
    far = G()
    for i in range(30):
        a = i * 2.39996 + rng.uniform(-.15, .15)
        el = 1.25 - 1.5 * (i / 29) ** 1.15 + rng.uniform(-.08, .08)
        L_ = rng.uniform(2.3, 2.9) * (.8 if i < 4 else 1)
        k = 6
        p, q = c + np.array([math.cos(a) * .15, .15, math.sin(a) * .15]), []
        e = el
        for j in range(k):
            q.append(p.copy())
            p = p + np.array([math.cos(a) * math.cos(e), math.sin(e), math.sin(a) * math.cos(e)]) * L_ / (k - 1)
            e -= rng.uniform(.24, .36)
        side = (-math.sin(a), 0, math.cos(a))
        wd = np.array([.5, .8, .86, .84, .74, .55]) * 1.0
        t = tuple(np.array([1, 1, 1]) * rng.uniform(.8, 1.12))
        strip(f, q, wd, side, 'frond', .22, c, t)
        if i % 2 == 0:
            strip(far, [q[0], q[2], q[5]], [.7, .95, .8], side, 'frond', .1, c, t)
    for i in range(11):
        a = rng.uniform(0, 6.283)
        L_ = rng.uniform(1.5, 2.2)
        p = c + np.array([math.cos(a) * .2, -.1, math.sin(a) * .2])
        q = [p, p + [math.cos(a) * .3, -.25, math.sin(a) * .3], p + [math.cos(a) * .42, -L_ * .6, math.sin(a) * .42], p + [math.cos(a) * .36, -L_, math.sin(a) * .36]]
        strip(f, q, [.3, .55, .6, .4], (-math.sin(a), 0, math.cos(a)), 'dry', .3, None)
    fw = G().tube([pts[0], pts[n // 2], pts[-1]], [.23, .19, .16], 5, 'bark')
    return (w, f), (fw, far)


def tree(seed):
    """Olive or ficus like tree: forked trunk and a crown of leaf cards."""
    rng = np.random.default_rng(seed)
    w, f, far = G(), G(), G()
    tips = []

    def grow(p, d, L_, r, lv):
        q = [p]
        for i in range(3):
            d = d + rng.uniform(-.22, .22, 3) + np.array([0, .05, 0])
            d /= np.linalg.norm(d)
            q.append(q[-1] + d * L_ / 3)
        w.tube(q, [r, r * .85, r * .74, r * .62], [9, 6, 5, 4][min(lv, 3)], 'bark', (.8, .75, .66))
        if lv >= 2:
            tips.extend([q[2], q[3]])
        if lv < 3:
            for i in range(3 if lv else 4):
                a = rng.uniform(0, 6.283)
                e = np.array([math.cos(a), rng.uniform(.25, .9), math.sin(a)])
                dd = d * .5 + e / np.linalg.norm(e) * .75
                grow(q[-1] if i else q[2], dd / np.linalg.norm(dd), L_ * rng.uniform(.62, .8), r * .58, lv + 1)
    grow(np.array([0, -.05, 0]), np.array([rng.uniform(-.15, .15), 1, rng.uniform(-.15, .15)]), rng.uniform(1.4, 1.8), .17, 0)
    tips = np.array(tips)
    c = tips.mean(0) - [0, .5, 0]
    k = 0
    for t in tips:
        for _ in range(3):
            p = t + rng.normal(0, .22, 3)
            o = p - c
            o /= np.linalg.norm(o) + 1e-6
            a = rng.uniform(0, 6.283)
            up = o * .6 + np.array([rng.uniform(-.5, .5), .5, rng.uniform(-.5, .5)])
            up /= np.linalg.norm(up)
            sd = np.cross(up, [math.cos(a), .2, math.sin(a)])
            s = rng.uniform(.85, 1.25)
            card = ['leaf_a', 'leaf_b'][(seed + k) % 2 if rng.random() < .25 else seed % 2]
            tn = tuple(np.array([1, 1, 1]) * rng.uniform(.72, 1.12))
            strip(f, [p - up * s * .5, p, p + up * s * .5], [s, s, s], sd, card, .12, c, tn)
            if k % 4 == 0:
                strip(far, [p - up * s, p, p + up * s], [s * 2, s * 2, s * 2], sd, card, .1, c, tn)
            k += 1
    fw = G().tube([(0, 0, 0), tuple(np.array([c[0] * .6, 1.6, c[2] * .6])), tuple(c + [0, .5, 0])], [.17, .12, .05], 5, 'bark', (.8, .75, .66))
    return (w, f), (fw, far)


def shrub(card, w, h, seed):
    rng = np.random.default_rng(seed)
    f = G()
    c = np.array([0, h * .25, 0])
    for i in range(3):
        a = i * math.pi / 3 + rng.uniform(-.2, .2)
        s = np.array([math.cos(a), 0, math.sin(a)])
        o = np.array([-s[2], 0, s[0]]) * rng.uniform(-.06, .06)
        strip(f, [o + [0, -.03, 0], o + [0, h * .5, 0], o + [0, h, 0]], [w] * 3, s, card, .0, c)
    far = G()
    strip(far, [(0, -.03, 0), (0, h, 0)], [w, w], (1, 0, 0), card, 0, c)
    strip(far, [(0, -.03, 0), (0, h, 0)], [w, w], (0, 0, 1), card, 0, c)
    return (G(), f), (G(), far)


# name -> ((wood near, leaves near), (wood far, leaves far))
PLANTS = {}
for _k in range(3):
    PLANTS[f'palm_{_k}'] = palm(300 + _k)
    PLANTS[f'tree_{_k}'] = tree(400 + _k)
for _k, (_c, _w, _h) in enumerate((('shrub_a', 1.35, 1.35), ('shrub_d', 1.1, 1.1), ('grass', 1.5, .75), ('weed', .6, .6))):
    PLANTS[f'shrub_{_k}'] = shrub(_c, _w, _h, 500 + _k)

if __name__ == '__main__':
    if sys.argv[1:] == ['cards']:
        cards()
    for n_, (a_, b_) in PLANTS.items():
        q = lambda g: len(g.merged()[8]) if g.parts else 0
        print(n_, 'near', q(a_[0]), q(a_[1]), 'far', q(b_[0]), q(b_[1]))
