"""Looks for faces of the level that lie on the same plane and cover each other: they are drawn at the same depth and flicker.
usage: python check_level.py [parts]   (parts: also everything that is placed, not only walls, floors and loose geometry)"""
import sys
from collections import Counter
import numpy as np
from flat import pairs
from geo import LAYERS, OUT
import scene as S

def level(parts):
    c = np.load(f'{OUT}/city.npz')
    names = [str(x) for x in c['names']]
    P, I, lab = [c['pos']], [c['idx']], []
    reg, gr = c['reg'], int(c['ground'])
    lay = np.array([l['id'] for l in LAYERS] + ['?'] * (256 - len(LAYERS)))
    r = reg[c['idx'][:, 0]]
    lab.append(np.where(r == gr, 'ground', np.char.add(np.where(r < 0, 'loose:', 'wall:'), lay[c['lay'][c['idx'][:, 0]]])))
    if parts:
        import json
        lib = S.library(names, json.load(open(f'{OUT}/tiles.json')))
        inst = c['inst']
        keep = [i for i, q in enumerate(inst) if not names[int(q[0])].startswith(('tree', 'palm', 'shrub', 'branches', 'stone', 'tire', 'trashbag'))]
        e = S.expand(inst[keep], names, lib, False)
        k = len(P[0])
        for kind in (0, 1):
            P.append(e[kind]['pos'])
            I.append(e[kind]['idx'].astype(np.int64) + k)
            k += len(e[kind]['pos'])
            lab.append(np.array(names)[inst[keep][:, 0].astype(int)][e[kind]['inst'][e[kind]['idx'][:, 0]]])
    return np.concatenate(P), np.concatenate(I), np.concatenate([x.astype('U24') for x in lab])


def main():
    P, I, lab = level('parts' in sys.argv)
    r, n = pairs(P, I)
    c, at = Counter(), {}
    for a, b in r:
        k = ' | '.join(sorted((lab[a], lab[b])))
        c[k] += 1
        at.setdefault(k, []).append((a, b))
    print(len(I), 'triangles,', len(r), 'pairs on the same plane')
    for k, v in c.most_common(40):
        a, b = at[k][len(at[k]) // 2]
        print(f'{v:6} {k:46} normal {n[a].round(1)} at {P[I[a]].mean(0).round(2)} {P[I[b]].mean(0).round(2)}')
        if 'show' in sys.argv:
            print('      ', P[I[a]].round(3).tolist(), P[I[b]].round(3).tolist())
    return len(r)


if __name__ == '__main__':
    sys.exit(1 if main() else 0)
