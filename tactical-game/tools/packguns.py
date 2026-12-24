"""Packs baked weapons for the client: python packguns.py [name ...] -> public/assets/guns/<name>.bin and <name>_{c,n,m}[_s].avif"""
import json, os, sys
import numpy as np
from PIL import Image
from pack import avif, container

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, DST = f'{HERE}/.cache/out/guns', f'{HERE}/../public/assets/guns'
os.makedirs(DST, exist_ok=True)
names = sys.argv[1:] or ['m4', 'optics', 'launcher', 'negev', 'mag', 'red', 'gear']
for n in names:
    if not os.path.exists(f'{SRC}/{n}_c.png') or not os.path.exists(f'{SRC}/{n}.npz'):
        print(n, 'is not baked yet')
        continue
    a = np.load(f'{SRC}/{n}.npz')
    parts, out = {}, {}
    for k in sorted({q.rsplit('_', 1)[0] for q in a.files}):
        p = a[f'{k}_pos']
        lo, hi = p.min(0), p.max(0)
        c, s = (lo + hi) / 2, float((hi - lo).max() / 2) or 1.0
        nor = a[f'{k}_nor']
        out[f'{k}_p'] = np.hstack([np.round((p - c) / s * 32767), np.zeros((len(p), 1))]).astype('<i2').ravel()
        out[f'{k}_n'] = np.hstack([np.round(np.clip(nor, -1, 1) * 127), np.zeros((len(p), 1))]).astype('i1').ravel()
        out[f'{k}_u'] = np.round(np.clip(a[f'{k}_uv'], 0, 1) * 65535).astype('<u2').ravel()
        out[f'{k}_i'] = a[f'{k}_idx'].astype('<u2' if len(p) < 65536 else '<u4').ravel()
        parts[k] = dict(c=[round(float(v), 6) for v in c], s=round(s, 6), lo=[round(float(v), 4) for v in lo], hi=[round(float(v), 4) for v in hi], tris=len(a[f'{k}_idx'].ravel()) // 3)
    container(f'{DST}/{n}.bin', out, dict(parts=parts, meta=json.load(open(f'{SRC}/{n}.json'))))
    size = os.path.getsize(f'{DST}/{n}.bin')
    for k, q in (('c', 66), ('n', 68), ('m', 60)):
        im = Image.open(f'{SRC}/{n}_{k}.png').convert('RGB')
        for sfx, w in (('', 2048), ('_s', 1024)):
            w = w // 2 if k == 'm' else w
            t = im if im.size[0] == w else im.resize((w, w), Image.BOX)
            b = avif(t, q, '4:4:4' if k != 'c' else '4:2:0')
            open(f'{DST}/{n}_{k}{sfx}.avif', 'wb').write(b)
            size += len(b)
    print(n, 'vertices', {k: len(out[f'{k}_p']) // 4 for k in parts}, size // 1024, 'KB', flush=True)
