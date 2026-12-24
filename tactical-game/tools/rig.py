"""Arms of the soldier as one skinned mesh per side: 23 bones, one unit = one metre, game axes (x right, y up, z back), every transform at identity.
Everything is worked out for the left arm. The right arm is its mirror image, so a right hand is solved on a mirrored weapon."""
import math
import numpy as np
import human as H

SOLDIER_M = 1.80
# name, parent, MakeHuman bone
BONES = [('upper', None, 'upperarm01'), ('fore', 'upper', 'lowerarm01'), ('twist', 'fore', 'lowerarm02'), ('hand', 'twist', 'wrist')]
BONES += [(f'palm{k}', 'hand', f'metacarpal{k}') for k in (1, 2, 3, 4)]
BONES += [(f't{j}', 'hand' if j == 1 else f't{j - 1}', f'finger1-{j}') for j in (1, 2, 3)]
BONES += [(f'f{f}{j}', f'palm{f - 1}' if j == 1 else f'f{f}{j - 1}', f'finger{f}-{j}') for f in (2, 3, 4, 5) for j in (1, 2, 3)]
NAMES = [b[0] for b in BONES]
PARENT = [NAMES.index(b[1]) if b[1] else -1 for b in BONES]
IX = {n: i for i, n in enumerate(NAMES)}
HAND = list(range(3, len(BONES)))


def person(height_m=SOLDIER_M):
    """Body whose own height is the wanted one, so that no scale has to be applied afterwards."""
    lo, hi = 0.0, 1.0
    for _ in range(18):
        k = (lo + hi) / 2
        P = H.soldier(muscle=.74, weight=.52, height=k)
        h = (P[:13380, 1].max() - P[:13380, 1].min()) * .1
        lo, hi = (k, hi) if h < height_m else (lo, k)
    return P, h


def game(p):
    """MakeHuman (decimetres, facing +z) to game axes in metres. A turn by 180 degrees, nothing is mirrored."""
    return p * [-.1, .1, -.1]


class Arm:
    """Left arm in its rest position."""

    def __init__(self):
        P, self.height = person()
        self.P = game(P)
        J = {k: game(v) for k, v in H.joints(P).items()}
        self.head = np.array([J[f'{b[2]}.L____head'] for b in BONES])
        self.tail = np.array([J[('upperarm02' if b[0] == 'upper' else b[2]) + '.L____tail'] for b in BONES])
        W = self.head[IX['hand']]
        base = np.mean([self.head[IX[f'f{f}1']] for f in (2, 3, 4, 5)], 0)
        d = H.unit(base - W)
        s = self.head[IX['f21']] - self.head[IX['f51']]
        s = H.unit(s - d * (s @ d))
        n = np.cross(d, s)
        self.d, self.s, self.n = d, s, n
        # Axis of bending for every joint, positive = towards the palm.
        ax = np.zeros((len(BONES), 3))
        flex = H.unit(np.cross(d, n))
        for i in range(4, 8):
            ax[i] = flex
        for f in (2, 3, 4, 5):
            u = H.unit(self.tail[IX[f'f{f}3']] - self.head[IX[f'f{f}1']])
            a = H.unit(np.cross(u, n))
            for j in (1, 2, 3):
                ax[IX[f'f{f}{j}']] = a
        b1, b3 = (H.unit(self.tail[IX[k]] - self.head[IX[k]]) for k in ('t1', 't3'))
        a = H.unit(np.cross(b1, b3))
        for j in (1, 2, 3):
            ax[IX[f't{j}']] = a
        self.axis = ax
        self.thumb_side = H.unit(np.cross(a, b1))
        # Skin weights on the reduced skeleton.
        B, w = [b['name'] for b in H.bones()], H.weights()[:13380]
        full = np.zeros((13380, len(BONES)))
        for i, b in enumerate(B):
            if not b.endswith('.L'):
                continue
            k = b[:-2]
            k = 'upperarm01' if k in ('upperarm01', 'upperarm02') else k
            for j, q in enumerate(BONES):
                if q[2] == k:
                    full[:, j] += w[:, i]
        self.share = full.sum(1)
        self.weight = full / np.maximum(full.sum(1, keepdims=True), 1e-9)

    def bones(self, turns, root=None):
        """turns: {bone: 3x3 in rest axes about its own head}. Returns 4x4 matrices from rest to posed."""
        G = np.zeros((len(BONES), 4, 4))
        for i, n in enumerate(NAMES):
            M = np.eye(4)
            if n in turns:
                M[:3, :3] = turns[n]
                M[:3, 3] = self.head[i] - turns[n] @ self.head[i]
            G[i] = (G[PARENT[i]] if PARENT[i] >= 0 else (np.eye(4) if root is None else root)) @ M
        return G

    def fingers(self, a):
        """a: angles in degrees. fK = (sideways, base, middle, end), t = (base, sideways, roll, middle, end), cup = bend of the palm."""
        t = {}
        r = lambda ax, g: H.rot(ax, math.radians(g))
        for k, g in zip((3, 4), (a.get('cup', 0) * .5, a.get('cup', 0))):
            t[f'palm{k}'] = r(self.axis[IX[f'palm{k}']], g)
        for f in (2, 3, 4, 5):
            sd, g1, g2, g3 = a.get(f'f{f}', (0, 0, 0, 0))
            x = self.axis[IX[f'f{f}1']]
            t[f'f{f}1'] = r(self.n, sd) @ r(x, g1)
            t[f'f{f}2'], t[f'f{f}3'] = r(x, g2), r(x, g3)
        b, sd, ro, m, e = a.get('t', (0, 0, 0, 0, 0))
        x = self.axis[IX['t1']]
        u = H.unit(self.tail[IX['t1']] - self.head[IX['t1']])
        t['t1'] = r(self.thumb_side, sd) @ r(x, b) @ r(u, ro)
        t['t2'], t['t3'] = r(x, m), r(x, e)
        return t


def skin(V, W, G):
    M = np.einsum('vb,bij->vij', W, G)
    return np.einsum('vij,vj->vi', M[:, :3, :3], V) + M[:, :3, 3]


if __name__ == '__main__':
    a = Arm()
    print('height', round(a.height, 4), 'upper arm', np.linalg.norm(a.head[1] - a.head[0]).round(4), 'forearm', np.linalg.norm(a.head[3] - a.head[1]).round(4))
    print('left hand on the left side (x < 0):', a.head[3][0] < 0)
    print('d', a.d.round(3), 's', a.s.round(3), 'n', a.n.round(3))
    G = a.bones(a.fingers({f'f{f}': (0, 60, 60, 40) for f in (2, 3, 4, 5)}))
    for f in (2, 3, 4, 5):
        k = IX[f'f{f}3']
        tip = G[k] @ np.append(a.tail[k], 1)
        print(f'finger {f}: tip moves towards the palm by', round(float((tip[:3] - a.tail[k]) @ a.n) * 1000, 1), 'mm', 'length', round(sum(np.linalg.norm(a.tail[IX[f"f{f}{j}"]] - a.head[IX[f"f{f}{j}"]]) for j in (1, 2, 3)) * 1000, 1))
    print('hand width', np.linalg.norm(a.head[IX['f21']] - a.head[IX['f51']]).round(4), 'wrist to middle finger tip', np.linalg.norm(a.tail[IX['f33']] - a.head[3]).round(4))
