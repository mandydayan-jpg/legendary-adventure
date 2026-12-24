"""Human body from the MakeHuman data set (CC0, npm package ara3d-data 1.4.0): shape, joints, skin weights and posing.
Units of the data: decimetres, y up, facing +z, left side at +x."""
import gzip, json, os, struct
import numpy as np

DATA = f'{os.path.dirname(os.path.abspath(__file__))}/.cache/npm/ara3d-data-1.4.0/assets/'
TYPES = dict(Float32Array='<f4', Int16Array='<i2', Uint16Array='<u2', Uint32Array='<u4', Int32Array='<i4', Uint8Array='u1', Int8Array='i1')
_cache = {}


def load(name):
    if name in _cache:
        return _cache[name]
    b = gzip.decompress(open(DATA + name, 'rb').read())
    n = struct.unpack('<I', b[4:8])[0]
    h = json.loads(b[8:8 + n])
    d = b[8 + n:]
    _cache[name] = h['meta'], {a['name']: np.frombuffer(d, TYPES[a['type']], a['length'], a['offset']) for a in h['arrays']}
    return _cache[name]


def targets():
    if 'targets' in _cache:
        return _cache['targets']
    m, a = load('targets.pack')
    c = [(a[k + 'lo'], a[k + 'hi']) for k in 'xyz']
    full = [np.zeros(len(a['xlo']), np.int16) for _ in range(3)]
    for t, n, *_ in m['targets'].values():
        for e in range(3):
            v = c[e][0][t:t + n].astype(np.uint32) | (c[e][1][t:t + n].astype(np.uint32) << 8)
            full[e][t:t + n] = (np.cumsum(v) & 65535).astype(np.uint16).view(np.int16)
    _cache['targets'] = m, dict(idx=a['idx'], dx=full[0], dy=full[1], dz=full[2])
    return _cache['targets']


def body(weights):
    m, a = load('base.pack')
    tm, ta = targets()
    p = a['positions'].reshape(-1, 3).astype(np.float64).copy()
    for name, w in weights.items():
        if not w:
            continue
        s, n, sc = tm['targets'][name][:3]
        i = np.cumsum(ta['idx'][s:s + n].astype(np.int64))
        np.add.at(p, i, np.stack([ta['dx'][s:s + n], ta['dy'][s:s + n], ta['dz'][s:s + n]], 1) * sc * w)
    return p


def soldier(muscle=.75, weight=.5, age='young', race=(('caucasian', 1.0),), height=.62, extra=None):
    """muscle, weight and height in 0..1 with 0.5 = average."""
    def mix(v, lo, mid, hi):
        return {mid: 1 - abs(v - .5) * 2, (hi if v > .5 else lo): abs(v - .5) * 2}
    w = {f'macrodetails/{r}-male-{age}': k for r, k in race}
    for m, km in mix(muscle, 'minmuscle', 'averagemuscle', 'maxmuscle').items():
        for g, kg in mix(weight, 'minweight', 'averageweight', 'maxweight').items():
            if km * kg <= 0:
                continue
            w[f'macrodetails/universal-male-{age}-{m}-{g}'] = km * kg
            if height != .5:
                w[f'macrodetails/height/male-{age}-{m}-{g}-{"max" if height > .5 else "min"}height'] = km * kg * abs(height - .5) * 2
    w.update(extra or {})
    return body(w)


def joints(P):
    m, _ = load('base.pack')
    return {k: P[v].mean(0) for k, v in m['joints'].items()}


def bones():
    m, _ = load('base.pack')
    return m['bones']


def weights():
    """Vertices x bones."""
    if 'weights' in _cache:
        return _cache['weights']
    m, a = load('base.pack')
    n = len(a['wOff']) - 1
    W = np.zeros((n, len(m['bones'])))
    v = np.repeat(np.arange(n), np.diff(a['wOff']))
    np.add.at(W, (v, a['wBone']), a['wVal'])
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    _cache['weights'] = W
    return W


def faces():
    m, a = load('base.pack')
    return a['faceVerts'].reshape(-1, 4).astype(np.int64), a['faceUVs'].reshape(-1, 4).astype(np.int64), a['uvs'].reshape(-1, 2)


def rot(axis, ang):
    x, y, z = np.asarray(axis, float) / np.linalg.norm(axis)
    c, s = np.cos(ang), np.sin(ang)
    C = 1 - c
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])


def unit(v):
    return np.asarray(v, float) / np.linalg.norm(v)


def pose(P, turns):
    """turns: {bone: 3x3 rotation in body space about the head of the bone, applied after its parent}. Linear blend skinning."""
    J = joints(P)
    B = bones()
    idx = {b['name']: i for i, b in enumerate(B)}
    T = [None] * len(B)

    def get(i):
        if T[i] is None:
            b = B[i]
            par = get(idx[b['parent']]) if b['parent'] in idx else np.eye(4)
            M = np.eye(4)
            if b['name'] in turns:
                h = J[b['head']]
                R = turns[b['name']]
                M[:3, :3] = R
                M[:3, 3] = h - R @ h
            T[i] = par @ M
        return T[i]
    A = np.stack([get(i) for i in range(len(B))])
    W = weights()
    M = np.einsum('vb,bij->vij', W, A)
    return np.einsum('vij,vj->vi', M[:, :3, :3], P) + M[:, :3, 3], A


def fit(P, name):
    """Clothing and other proxies follow the body: position from three body vertices plus a scaled offset."""
    m, a = load(f'proxies/{name}.pack')
    r = a['refs'].reshape(-1, 3)
    w = a['weights'].reshape(-1, 3)
    o = a['offsets'].reshape(-1, 3).astype(float)
    k = np.array([abs(P[q[0]][i] - P[q[1]][i]) / q[2] for i, q in enumerate(m['scale'])]) if m.get('scale') else np.ones(3)
    v = (P[r] * w[..., None]).sum(1) + o * k
    fs = a['faceSizes']
    if len(a['faceVerts']) == 4 * len(fs):
        fv, fu = a['faceVerts'].reshape(-1, 4), a['faceUVs'].reshape(-1, 4)
    else:
        raise ValueError(f'{name}: faces of mixed size')
    return dict(v=v, faces=fv.astype(np.int64), fuv=fu.astype(np.int64), uv=a['uvs'].reshape(-1, 2), refs=r, w=w, meta=m, hide=a['deleteVerts'])
