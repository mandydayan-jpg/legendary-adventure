"""Packs geometry, light and textures for the browser. usage: python pack.py geo|light|cubes|tex|all (cubes: only the light of the parts, light.bin)
Binary container: magic 'TGP1', uint32 header length, JSON header {name: [type, offset, count]}, then the arrays (4 byte aligned), all gzipped."""
import gzip, io, json, os, struct, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageOps
from geo import LAYERS, OUT, HERE
import scene as S

DST = f'{HERE}/../public/assets/level'
TYPES = {'int8': 'i1', 'uint8': 'u1', 'int16': 'i2', 'uint16': 'u2', 'int32': 'i4', 'uint32': 'u4', 'float32': 'f4'}


def container(path, arrays, meta):
    head, body, o = {'meta': meta}, [], 0
    for k, a in arrays.items():
        a = np.ascontiguousarray(a)
        head[k] = [TYPES[a.dtype.name], o, int(a.size)]
        b = a.tobytes()
        b += b'\0' * (-len(b) % 4)
        body.append(b)
        o += len(b)
    h = json.dumps(head, separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    raw = b'TGP1' + struct.pack('<I', len(h)) + h + b''.join(body)
    z = gzip.compress(raw, 9, mtime=0)
    open(path, 'wb').write(z)
    print(os.path.basename(path), len(raw) // 1024, 'KB ->', len(z) // 1024, 'KB')


def blobs(path, items, meta=None):
    """Several image files in one: uint32 header length, JSON {meta, files: [[name, offset, size]]}, data."""
    o, idx = 0, []
    for n, b in items:
        idx.append([n, o, len(b)])
        o += len(b)
    h = json.dumps({'meta': meta or {}, 'files': idx}, separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    with open(path, 'wb') as f:
        f.write(b'TGB1' + struct.pack('<I', len(h)) + h)
        for _, b in items:
            f.write(b)
    print(os.path.basename(path), len(items), 'images', (o + len(h)) // 1024, 'KB')


def i8(n):
    return np.clip(np.round(n * 127), -127, 127).astype(np.int8)


def tint8(t):
    return np.clip(np.round(t * 127.5), 0, 255).astype(np.uint8)


def uvrep(uv, lay, idx, quant=True):
    """Metres to repeats, moved near zero per connected face group so that 16 bits are enough."""
    size = np.array([l['size'] for l in LAYERS] + [1.0] * (256 - len(LAYERS)), np.float32)
    q = uv / size[lay][:, None]
    # Union of triangles by shared vertices.
    par = np.arange(len(uv))
    for _ in range(12):
        m = par[idx].min(1)
        np.minimum.at(par, idx[:, 0], m)
        np.minimum.at(par, idx[:, 1], m)
        np.minimum.at(par, idx[:, 2], m)
        par = par[par]
    base = np.full((len(uv), 2), np.inf)
    np.minimum.at(base, par, q)
    q = q - np.floor(base[par])
    if not quant:
        return q.astype(np.float32)
    top = np.abs(q).max()
    if top > 31.9:
        print('  uv range too large:', top)
    return np.clip(np.round(q * 1024), -32767, 32767).astype(np.int16)


def geo():
    c = np.load(f'{OUT}/city.npz')
    b = np.load(f'{OUT}/bake_meta.npz')
    tiles = json.load(open(f'{OUT}/tiles.json'))
    ao = np.load(f'{OUT}/ao.npz')
    names = [str(n) for n in c['names']]
    ord_ = S.order(c['inst'])
    pos = np.empty(len(ord_), int)
    pos[ord_] = np.arange(len(ord_))
    inst = c['inst'][ord_]
    lib = S.library(names, tiles)
    from kit import PARTS
    # ------------------------------------------------ part library
    A = {k: [] for k in ('pos', 'nor', 'uv', 'lay', 'tint', 'idx')}
    table, seen = [], {}
    nv = ni = 0
    TW, TH = tiles['_size']
    for n in names:
        row = {'n': n, 'lod': []}
        ext = np.concatenate([m['pos'] for _, m in lib[n][0]])
        row['lo'], row['hi'] = [[round(float(x), 3) for x in e] for e in (ext.min(0), ext.max(0))]
        row['fine'] = bool(n in PARTS and PARTS[n].fine)
        al = S.ALIAS.get(n, (n, None))
        if al[1]:
            row['tint'] = al[1]
        for lod in (0, 1):
            key = (al[0], lod, *al[2:])
            if key not in seen:
                r = []
                for kind, m in lib[n][lod]:
                    k = len(m['pos'])
                    A['pos'].append(np.clip(np.round(m['pos'] * 2048), -32767, 32767).astype(np.int16))
                    A['nor'].append(i8(m['nor']))
                    a = ao[f'{n}:{lod}'] if n in PARTS else np.ones(k)
                    a8 = np.clip(a * 255, 0, 255).astype(np.uint8)
                    if kind == 0:
                        A['uv'].append(uvrep(m['uv'], m['lay'], m['idx']))
                        A['lay'].append(np.stack([m['lay'], m['lay2'], np.clip(m['blend'] * 255, 0, 255).astype(np.uint8), a8], 1))
                    else:
                        # uv of the atlas in 1/65536, stored as int16 bits.
                        A['uv'].append(np.clip(np.round(m['uv'] * 65535), 0, 65535).astype(np.uint16).view(np.int16))
                        A['lay'].append(np.stack([np.zeros(k, np.uint8), np.zeros(k, np.uint8), np.zeros(k, np.uint8), a8], 1))
                    A['tint'].append(tint8(m['tint']))
                    A['idx'].append(m['idx'].astype(np.uint32).ravel())
                    r.append([kind, nv, k, ni, m['idx'].size])
                    nv += k
                    ni += m['idx'].size
                seen[key] = r
            row['lod'].append(seen[key])
        table.append(row)
    out = {f'p_{k}': np.concatenate(v) for k, v in A.items()}
    # ------------------------------------------------ placed parts, by chunk
    ch = S.chunk_of(inst[:, 1], inst[:, 3])
    out['i_part'] = inst[:, 0].astype(np.uint8 if len(names) < 256 else np.uint16)
    out['i_pos'] = inst[:, 1:4].astype(np.float32)
    out['i_rot'] = np.round(((inst[:, 4:7] + 180) % 360 - 180) * 100).astype(np.int16)
    out['i_scale'] = inst[:, 7:10].astype(np.float32)
    out['i_tint'] = tint8(inst[:, 10:13])
    out['i_chunk'] = np.searchsorted(ch, np.arange(S.NCH ** 2 + 1)).astype(np.uint32)
    out['i_first'] = b['first'].astype(np.uint32)
    out['i_count'] = b['count']
    out['i_grid'] = b['grid'].astype(np.float32)
    # ------------------------------------------------ large surfaces, by chunk; the ground is its own mesh
    P, I = c['pos'], c['idx']
    reg, gr = c['reg'], int(c['ground'])
    loose = np.full(len(P), -1, np.int64)
    loose[b['used']] = np.arange(len(b['used']))
    cen = P[I].mean(1)
    cls = np.where(reg[I[:, 0]] == gr, 2, np.where(reg[I[:, 0]] < 0, 1, 0))
    tc = S.chunk_of(cen[:, 0], cen[:, 2])
    uv = np.zeros((len(P), 2), np.float32)
    m = reg != gr
    remap = np.cumsum(m) - 1
    uv[m] = uvrep(c['uv'][m], c['lay'][m], remap[I[m[I].all(1)]], False)
    for g, nm in ((0, 'b'), (1, 'l')):
        sel = [np.nonzero((cls == g) & (tc == k))[0] for k in range(S.NCH ** 2)]
        V, T, vs, ts = [], [], [0], [0]
        for s in sel:
            u, inv = np.unique(I[s], return_inverse=True)
            V.append(u)
            T.append(inv.reshape(-1))
            vs.append(vs[-1] + len(u))
            ts.append(ts[-1] + inv.size)
        v = np.concatenate(V).astype(int)
        org = np.repeat(np.array([[-S.HALF + S.CH * (k % S.NCH + .5), 0, -S.HALF + S.CH * (k // S.NCH + .5)] for k in range(S.NCH ** 2)]), np.diff(vs), 0)
        out[f'{nm}_pos'] = np.clip(np.round((P[v] - org) * 1000), -32767, 32767).astype(np.int16)
        far = np.abs(P[v] - org).max()
        out[f'{nm}_nor'] = i8(c['nor'][v])
        out[f'{nm}_uv'] = uv[v]
        out[f'{nm}_lay'] = np.stack([c['lay'][v], c['lay2'][v], np.clip(c['blend'][v] * 255, 0, 255).astype(np.uint8), np.full(len(v), 255, np.uint8)], 1)
        out[f'{nm}_tint'] = tint8(c['tint'][v])
        if g == 0:
            q = b['lm'][v].copy()
            q[:, 1] = 1 - q[:, 1]
            out['b_lm'] = np.round(q * 65535).astype(np.uint16)
        else:
            out['l_src'] = loose[v].astype(np.uint32)
        out[f'{nm}_idx'] = np.concatenate(T).astype(np.uint16 if max(np.diff(vs)) < 65536 else np.uint32)
        out[f'{nm}_vs'] = np.array(vs, np.uint32)
        out[f'{nm}_ts'] = np.array(ts, np.uint32)
        print(nm, len(v), 'vertices', ts[-1] // 3, 'triangles, reach', far)
    s = I[cls == 2]
    u, inv = np.unique(s, return_inverse=True)
    out['g_pos'] = P[u].astype(np.float32)
    out['g_nor'] = i8(c['nor'][u])
    q = b['lm'][u].copy()
    q[:, 1] = 1 - q[:, 1]
    out['g_lm'] = q.astype(np.float32)
    out['g_idx'] = inv.reshape(-1).astype(np.uint32)
    for k in list(out):
        out[k] = out[k].reshape(-1)
    x, y = b['xy'][gr]
    d = float(b['dens'][gr])
    # Lightmap position of ground: u = gu + x * du, v = gv + z * dv
    W, H = int(b['W']), int(b['H'])
    meta = dict(parts=table, lm=[W, H], ground=[(x + S.PAD + .5 + S.HALF * d) / W, d / W, 1 - (y + S.PAD + .5 + S.HALF * d) / H, d / H], atlas=[TW, TH], layers=[{'id': l['id'], 'size': l['size'], 'avg': l['avg']} for l in LAYERS],
                lamps=[[round(float(v), 2) for v in l] for l in S.lamps(inst, names)], keys=S.KEYS, half=S.HALF, chunk=S.CH, dyn=[[int(pos[i]), int(b_)] for i, b_ in c['dyn']])
    container(f'{DST}/city.bin', out, meta)


MAX = np.array([1.25, .8, .8, .8, .8, 2.2])


def enc(a, ch):
    return np.clip(np.sqrt(np.clip(a, 0, None) / MAX[ch]) * 255 + .5, 0, 255).astype(np.uint8)


def smooth_lm(a, valid):
    """Small blur that never mixes in unused texels."""
    from scipy import ndimage as nd
    w = nd.gaussian_filter(valid.astype(np.float32), .85, truncate=2.4)
    return np.where(valid, nd.gaussian_filter(a * valid, .85, truncate=2.4) / np.maximum(w, 1e-4), a)


def light():
    from scipy import ndimage as nd
    b = np.load(f'{OUT}/bake_meta.npz')
    L = [np.load(f'{OUT}/light_{k}.npz') for k in range(6)]
    valid = np.zeros((int(b['H']), int(b['W'])), bool)
    c = np.load(f'{OUT}/city.npz')
    for (x, y), d, r in zip(b['xy'], b['dens'], c['regions']):
        w, h = np.ceil(r[:2] * d).astype(int) + 1
        valid[y + S.PAD - 1:y + S.PAD + h + 1, x + S.PAD - 1:x + S.PAD + w + 1] = True
    maps = [enc(smooth_lm(l['lm'].astype(np.float32), valid), k) for k, l in enumerate(L)]
    im = [np.dstack(maps[:3])[::-1], np.dstack(maps[3:])[::-1]]
    for k, a in enumerate(im):
        # Fill unused texels from their surroundings, that compresses better.
        i = nd.distance_transform_edt(~valid[::-1], return_distances=False, return_indices=True)
        a = a[tuple(i)]
        for sfx, w in (('', 4096), ('_s', 2048)):
            q = Image.fromarray(a)
            if w != 4096:
                q = q.resize((w, a.shape[0] * w // 4096), Image.BOX)
            q.save(f'{DST}/light{k}{sfx}.avif', quality=72 if w == 4096 else 78, subsampling='4:4:4', speed=5)
            print(f'light{k}{sfx}', q.size, os.path.getsize(f'{DST}/light{k}{sfx}.avif') // 1024, 'KB')
    m = Image.open(f'{OUT}/mask.png')
    m.resize((2048, m.size[1] // 2), Image.BOX).save(f'{DST}/mask.avif', quality=62, subsampling='4:4:4', speed=5)
    Image.open(f'{OUT}/splat.png').save(f'{DST}/splat.avif', quality=66, subsampling='4:4:4', speed=5)
    Image.open(f'{OUT}/drift.png').save(f'{DST}/drift.avif', quality=56, subsampling='4:4:4', speed=5)
    print('drift', os.path.getsize(f'{DST}/drift.avif') // 1024, 'KB')
    print('mask', os.path.getsize(f'{DST}/mask.avif') // 1024, 'KB splat', os.path.getsize(f'{DST}/splat.avif') // 1024, 'KB')
    cubes()


def mend(cu, b):
    """Places that ended up inside something solid saw no light at all, and the part there would be black.
    They take it from the lit places of the same part, otherwise from the darkest of its neighbours."""
    from scipy.spatial import cKDTree
    p, k = b['pts'], int(b['points'])
    lit = cu[:k, :, 0].max(1) >= .008
    own = np.repeat(np.arange(len(b['count'])), b['count'].astype(int).prod(1))
    at = np.nonzero(lit)[0]
    tree = cKDTree(p[at])
    out, done = cu.copy(), 0
    for i in np.nonzero(~lit)[0]:
        same = np.nonzero((own == own[i]) & lit)[0]
        if len(same):
            j = same[np.argmin(np.linalg.norm(p[same] - p[i], axis=1))]
        else:
            q = [at[m] for d, m in zip(*tree.query(p[i], 4, distance_upper_bound=1.3)) if np.isfinite(d)]
            if not q:
                continue
            j = min(q, key=lambda m: cu[m, :, 0].mean())
        out[i] = cu[j]
        done += 1
    print('places without light', int((~lit).sum()), 'mended', done)
    return out


def cubes():
    b = np.load(f'{OUT}/bake_meta.npz')
    L = [np.load(f'{OUT}/light_{k}.npz') for k in range(6)]
    k = int(b['points'])
    n = int(b['n'])
    q = mend(np.stack([l['cubes'].astype(np.float32) for l in L], -1), b)
    cu = np.stack([enc(q[..., i], i) for i in range(6)], -1)
    arr = dict(loose=np.stack([enc(l['loose'].astype(np.float32), i) for i, l in enumerate(L)], -1).reshape(-1), cubes=cu[:k].reshape(-1), grid=cu[k:].reshape(-1))
    container(f'{DST}/light.bin', arr, dict(max=MAX.tolist(), n=n, ys=b['ys'].tolist(), points=k))


def avif(im, q, ss='4:4:4'):
    f = io.BytesIO()
    im.save(f, 'AVIF', quality=q, subsampling=ss, speed=5)
    return f.getvalue()


def tex():
    layers()
    props()


def layers():
    ex = ThreadPoolExecutor(4)
    jobs = []
    for i, l in enumerate(LAYERS):
        for k in 'cn':
            jobs.append((f'{i}{k}', f'{OUT}/layers/{i}_{k}.png', k))
    for size in (1024, 512):
        def one(j):
            im = ImageOps.flip(Image.open(j[1]).convert('RGB'))  # first row = v 0
            if im.size[0] != size:
                im = im.resize((size, size), Image.LANCZOS)
            return j[0], avif(im, 58 if j[2] == 'c' else 60)
        blobs(f'{DST}/layers{size}.bin', list(ex.map(one, jobs)), {'size': size, 'count': len(LAYERS)})


def props():
    # Vehicles, furniture and small things share one picture.
    tiles = json.load(open(f'{OUT}/tiles.json'))
    W, H = tiles.pop('_size')
    print('props atlas', W, H)
    pages = []
    for k in 'cn':
        a = Image.new('RGB', (W, H), (128, 128, 180) if k == 'n' else (90, 85, 80))
        for n, (x, y, w, h) in tiles.items():
            a.paste(Image.open(f'{OUT}/tiles/{n}_{k}.png').convert('RGB'), (x, y))
        pages.append(a)
    for sfx, d in (('', 1), ('_s', 2)):
        for k, a in zip('cn', pages):
            q = ImageOps.flip(a if d == 1 else a.resize((W // d, H // d), Image.BOX))
            open(f'{DST}/props_{k}{sfx}.avif', 'wb').write(avif(q, 62 if k == 'c' else 64))
            print(f'props_{k}{sfx}', q.size, os.path.getsize(f'{DST}/props_{k}{sfx}.avif') // 1024, 'KB')
    f = ImageOps.flip(Image.open(f'{OUT}/foliage_c.png'))
    f.resize((1024, 1024), Image.LANCZOS).save(f'{DST}/foliage.avif', quality=70, subsampling='4:4:4', speed=5)
    print('foliage', os.path.getsize(f'{DST}/foliage.avif') // 1024, 'KB')


if __name__ == '__main__':
    os.makedirs(DST, exist_ok=True)
    w = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if w in ('geo', 'all'):
        geo()
    if w in ('light', 'all'):
        light()
    if w == 'cubes':
        cubes()
    if w in ('tex', 'all'):
        tex()
    if w == 'props':
        props()
