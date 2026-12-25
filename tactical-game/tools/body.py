"""Whole body of a fighter in its rest position: skeleton of the game, skin weights on it and helpers to measure the surface.
One unit = one metre, game axes (x right, y up, front -z), soles at y = 0, nothing carries a scale. It is the same person as in rig.py, so the arms of arms.py fit on."""
import numpy as np
import human as H
from rig import game, person

SKIN = 13380
# name, parent, joint of the body model it turns about, bones of the body model whose skin it takes over
BONES = [
    ('pelvis', None, None, ('root', 'pelvis', 'spine05')),
    ('spine1', 'pelvis', 'spine04____head', ('spine04', 'spine03')),
    ('spine2', 'spine1', 'spine02____head', ('spine02',)),
    ('chest', 'spine2', 'spine01____head', ('spine01', 'breast')),
    ('neck', 'chest', 'neck01____head', ('neck01', 'neck02')),
    ('head', 'neck', 'head____head', ('neck03', 'head')),
]
for _s in 'LR':
    BONES += [(f'clav{_s}', 'chest', f'clavicle.{_s}____head', (f'clavicle.{_s}', f'shoulder01.{_s}')), (f'upper{_s}', f'clav{_s}', f'upperarm01.{_s}____head', (f'upperarm01.{_s}', f'upperarm02.{_s}'))]
for _s in 'LR':
    # hip and knee turn half as far as the joint and keep the volume of the cloth there.
    BONES += [(f'hip{_s}', 'pelvis', f'upperleg01.{_s}____head', ()), (f'thigh{_s}', 'pelvis', f'upperleg01.{_s}____head', (f'upperleg01.{_s}', f'upperleg02.{_s}')),
              (f'knee{_s}', f'thigh{_s}', f'lowerleg01.{_s}____head', ()), (f'shin{_s}', f'thigh{_s}', f'lowerleg01.{_s}____head', (f'lowerleg01.{_s}', f'lowerleg02.{_s}')),
              (f'foot{_s}', f'shin{_s}', f'foot.{_s}____head', (f'foot.{_s}',)), (f'toe{_s}', f'foot{_s}', None, (f'toe.{_s}',))]
NAMES = [b[0] for b in BONES]
IX = {n: i for i, n in enumerate(NAMES)}
PARENT = [IX[b[1]] if b[1] else -1 for b in BONES]


class Body:
    def __init__(self, P0=None):
        P0 = person()[0] if P0 is None else P0
        self.raw = P0
        P = game(P0)
        self.drop = -float(P[:SKIN, 1].min())
        up = np.array([0, self.drop, 0])
        self.P = P + up
        J = {k: game(v) + up for k, v in H.joints(P0).items()}
        self.J = J
        head = np.zeros((len(BONES), 3))
        for i, (n, _, j, _) in enumerate(BONES):
            if j:
                head[i] = J[j]
        head[0] = (head[IX['thighL']] + head[IX['thighR']]) / 2
        for s in 'LR':
            # Ball of the foot: middle of the joints where the toes begin.
            q = np.mean([J[f'toe{k}-1.{s}____head'] for k in (1, 2, 3, 4, 5)], 0)
            head[IX[f'toe{s}']] = q
        self.head = head
        self.faces = H.faces()[0]
        self.faces = self.faces[(self.faces < SKIN).all(1)]
        # Also for the helpers of the body model that lie outside of the skin: clothes hang on them.
        self.W = self.weights(H.weights())

    def weights(self, w):
        """Weights of the body model (vertices x its bones) on the skeleton of the game."""
        out = np.zeros((len(w), len(BONES)))
        for i, b in enumerate(H.bones()):
            n = b['name']
            base, side = (n.rsplit('.', 1) + [''])[:2] if '.' in n else (n, '')
            to = None
            for j, (_, _, _, src) in enumerate(BONES):
                if n in src or base in src:
                    to = j
                    break
            if to is None:
                if base.startswith('toe'):
                    to = IX[f'toe{side}']
                elif base.startswith(('lowerarm', 'wrist', 'finger', 'metacarpal')):
                    to = IX[f'upper{side}']
                elif base.startswith('breast'):
                    to = IX['chest']
                else:
                    # Eyes, jaw, face and tongue.
                    to = IX['head']
            out[:, to] += w[:, i]
        s = out.sum(1, keepdims=True)
        out = out / np.maximum(s, 1e-9)
        return helpers(out)

    def sided(self, name, side):
        return self.head[IX[f'{name}{side}']]


def helpers(w):
    """Moves the skin that lies between two bones to the helper that turns half way."""
    w = w.copy()
    for s in 'LR':
        for half, a, b in ((f'hip{s}', 'pelvis', f'thigh{s}'), (f'knee{s}', f'thigh{s}', f'shin{s}')):
            m = np.minimum(w[:, IX[a]], w[:, IX[b]])
            w[:, IX[half]] += 2 * m
            w[:, IX[a]] -= m
            w[:, IX[b]] -= m
    return w


def unhelp(w):
    w = w.copy()
    for s in 'LR':
        for half, a, b in ((f'hip{s}', 'pelvis', f'thigh{s}'), (f'knee{s}', f'thigh{s}', f'shin{s}')):
            m = w[:, IX[half]] / 2
            w[:, IX[a]] += m
            w[:, IX[b]] += m
            w[:, IX[half]] = 0
    return w


def bent(v, w, q, t):
    """Skins vertices. q: turns (bones x 3 x 3), t: shifts, x' = q x + t."""
    M = np.einsum('vb,bij->vij', w, q)
    return np.einsum('vij,vj->vi', M, v) + w @ t


def pose(body, turns, at=None):
    """Matrices for turns of the bones in world axes: {bone: 3x3}. Bones that are not named go along with their parent, helpers half way."""
    from scipy.spatial.transform import Rotation as Ro
    n = len(BONES)
    q, j = np.zeros((n, 3, 3)), np.zeros((n, 3))
    for i, b in enumerate(BONES):
        p = PARENT[i]
        q[i] = turns.get(b[0], q[p] if p >= 0 else np.eye(3))
        j[i] = (body.head[0] if at is None else at) if p < 0 else j[p] + q[p] @ (body.head[i] - body.head[p])
    for s in 'LR':
        for half, a, b in ((f'hip{s}', 'pelvis', f'thigh{s}'), (f'knee{s}', f'thigh{s}', f'shin{s}')):
            r = Ro.from_matrix(q[IX[b]] @ q[IX[a]].T).as_rotvec() / 2
            q[IX[half]] = Ro.from_rotvec(r).as_matrix() @ q[IX[a]]
    t = j - np.einsum('bij,bj->bi', q, body.head)
    return q, t, j


if __name__ == '__main__':
    b = Body()
    print('height', round(float(b.P[:SKIN, 1].max()), 4))
    for n, h in zip(NAMES, b.head):
        print(f'{n:8s}', h.round(4))
    print('weights add up to one:', np.allclose(b.W.sum(1), 1), 'least', b.W.min().round(6))
