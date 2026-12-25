"""Builds the full geometry of the official level from the layout exported by export-map.ts.
usage: python city.py  ->  <cache>/out/city.npz (geometry, part instances, lightmap regions, stain masks)"""
import json, math, os, sys
import numpy as np
from geo import G, L, OUT, Atlas, Noise, boxuv, chunk, hexc, rotm
from kit import PARTS, WW, WH

M = json.load(open(f'{OUT}/map.json'))
FH, PAR, HALF = M['FLOOR_H'], M['PARAPET'], M['half']
nz = Noise(int(M['seed']) + 100)
UP = np.array([0, 1.0, 0])
SIDES = {'s': ((1, 0, 0), (0, 0, 1), 0), 'n': ((-1, 0, 0), (0, 0, -1), 180), 'e': ((0, 0, -1), (1, 0, 0), 90), 'w': ((0, 0, 1), (-1, 0, 0), 270)}
# Faces that meet at an edge have different cells there. Each one reaches this far over the edge, so that no gap can open between them.
LIP = .002


def shade(c, k):
    return tuple(np.asarray(c) * k)


class City:
    def __init__(self):
        self.g = G()
        self.reg_of = {}      # index of a mesh part -> lightmap region
        self.regions = []     # (w, h, density factor)
        self.inst = []
        self.stains = []      # painted into the mask image: (region, kind, s, t, size, strength)
        self.rng = np.random.default_rng(M['seed'])
        self.dyn = []         # (instance, breach): panels that the game can remove

    # -------------------------------------------------------- helpers
    def region(self, w, h, k=1.0):
        self.regions.append((w, h, k))
        return len(self.regions) - 1

    def put(self, name, x, y, z, yaw=0.0, s=(1, 1, 1), tint=(1, 1, 1), pitch=0.0, roll=0.0):
        s = (s, s, s) if isinstance(s, (int, float)) else s
        self.inst.append((name, x, y, z, yaw, pitch, roll, *s, *tint))

    def panel(self, o, u, v, W, H, layer='plaster', tint=(1, 1, 1), layer2=None, blend=None, holes=(), step=1.55, cells=None, cuts=((), ()), reg=None, at=(0, 0), k=1.0, lip=(0, 0, 0, 0), seams=()):
        """Flat rectangle with holes. o: corner, u and v: edge directions (u x v points out). cells(s, t) may return
        (layer, tint, layer2) for the cell with that centre. Everything shares one lightmap region.
        lip: how far the four edges (start and end of u, start and end of v) reach over the rectangle.
        seams: rectangles (s0, t0, s1, t1) along borders to another face on the same plane, a strip behind them closes the gap."""
        o, u, v = (np.asarray(a, float) for a in (o, u, v))
        if W < .03 or H < .03:
            return None
        n = np.cross(u, v)

        def axis(size, extra, a, b):
            c = {0.0, size}
            c |= {round(float(x), 4) for h in holes for x in (h[a], h[b]) if 0 < x < size}
            c |= {round(float(x), 4) for x in extra if 0 < x < size}
            c = sorted(c)
            out = [c[0]]
            for p, q in zip(c, c[1:]):
                if q - p < 1e-3:
                    continue
                m = max(1, math.ceil((q - p) / step - .15))
                out += [p + (q - p) * i / m for i in range(1, m + 1)]
            return np.array(out)
        S, T = axis(W, cuts[0], 0, 2), axis(H, cuts[1], 1, 3)
        ns, nt = len(S), len(T)
        gs, gt = np.meshgrid(S, T)
        es, et = np.zeros(ns), np.zeros(nt)
        es[0], es[-1], et[0], et[-1] = -lip[0], lip[1], -lip[2], lip[3]
        P = o + (gs + es)[..., None] * u + (gt + et[:, None])[..., None] * v
        P = P.reshape(-1, 3)
        cs, ct = np.meshgrid((S[1:] + S[:-1]) / 2, (T[1:] + T[:-1]) / 2)
        ok = np.ones(cs.shape, bool)
        for h in holes:
            ok &= ~((cs > h[0]) & (cs < h[2]) & (ct > h[1]) & (ct < h[3]))
        if not ok.any():
            return None
        if reg is None:
            reg = self.region(W, H, k)
        lm = np.stack([gs + at[0], gt + at[1]], -1).reshape(-1, 2)
        uv = boxuv(P, np.broadcast_to(n, P.shape))
        B = np.zeros(len(P)) if blend is None else np.clip(blend(P, gs.ravel(), gt.ravel()), 0, 1)
        groups = {}
        for j in range(nt - 1):
            for i in range(ns - 1):
                if ok[j, i]:
                    key = cells(cs[j, i], ct[j, i]) if cells else (layer, tint, layer2)
                    a = j * ns + i
                    groups.setdefault(key, []).extend([[a, a + 1, a + ns + 1], [a, a + ns + 1, a + ns]])
        for (la, ti, l2), I in groups.items():
            I = np.array(I)
            used, inv = np.unique(I, return_inverse=True)
            self.reg_of[len(self.g.parts)] = reg
            self.g.add(P[used], n, uv[used], inv.reshape(-1, 3), la, ti, l2, B[used], lm[used])
        for h in seams:
            q = np.array([(h[0], h[1]), (h[2], h[1]), (h[2], h[3]), (h[0], h[3])])
            p = o + q[:, :1] * u + q[:, 1:] * v - n * (.003 if h[2] - h[0] < .021 else .006)
            self.reg_of[len(self.g.parts)] = reg
            self.g.add(p, n, boxuv(p, np.broadcast_to(n, p.shape)), [[0, 1, 2], [0, 2, 3]], layer, tint, layer2, .3, np.clip(q, 0, [W, H]) + at)
        return reg

    def box(self, b, layer, tint=(1, 1, 1), skip='', layer2=None, blend=None, k=1.0, step=1.55, joints=None):
        """Lightmapped box from a collision box. joints: see joints()."""
        x0, y0, z0, x1, y1, z1 = b['x0'], b['y0'], b['z0'], b['x1'], b['y1'], b['z1']
        f = {
            's': ((x0, y0, z1), (1, 0, 0), UP, x1 - x0, y1 - y0), 'n': ((x1, y0, z0), (-1, 0, 0), UP, x1 - x0, y1 - y0),
            'e': ((x1, y0, z1), (0, 0, -1), UP, z1 - z0, y1 - y0), 'w': ((x0, y0, z0), (0, 0, 1), UP, z1 - z0, y1 - y0),
            'u': ((x0, y1, z1), (1, 0, 0), (0, 0, -1), x1 - x0, z1 - z0), 'd': ((x0, y0, z0), (1, 0, 0), (0, 0, 1), x1 - x0, z1 - z0),
        }
        for key, q in f.items():
            if key not in skip:
                self.panel(*q, layer=layer, tint=tint, layer2=layer2, blend=blend, k=k, step=step, **{'lip': (LIP,) * 4, **(joints or {}).get(key, {})})

    def reveal(self, o, u, n, hole, depth, layer, tint, bottom=True):
        """Inner faces of a hole in a wall. They stand out of the wall by a hair, that closes the seam to its cells."""
        o, u, n = (np.asarray(a, float) for a in (o, u, n))
        p = lambda s, t, d: o + u * s + UP * t - n * (d or -LIP)
        s0, t0, s1, t1 = hole
        self.g.quad(p(s0, t0, 0), p(s0, t0, depth), p(s0, t1, depth), p(s0, t1, 0), layer, tint)
        self.g.quad(p(s1, t0, depth), p(s1, t0, 0), p(s1, t1, 0), p(s1, t1, depth), layer, tint)
        self.g.quad(p(s0, t1, 0), p(s0, t1, depth), p(s1, t1, depth), p(s1, t1, 0), layer, tint)
        if bottom:
            # Under the sill of the window that stands in the hole, never on the same plane.
            b = t0 - .004
            self.g.quad(p(s0, b, depth), p(s0, b, 0), p(s1, b, 0), p(s1, b, depth), layer, tint)

    def blast(self, o, u, n, hole, reg, layer, tint, seed, room=True):
        """Shell hole: jagged opening inside the rectangular hole of a panel, broken edge, dark room behind."""
        rng = np.random.default_rng(seed)
        o, u, n = (np.asarray(a, float) for a in (o, u, n))
        s0, t0, s1, t1 = hole
        cx, cy = (s0 + s1) / 2, (t0 + t1) / 2
        k = 22
        A = np.linspace(0, 2 * math.pi, k, endpoint=False) + .07
        out, inn = [], []
        for a in A:
            c, s = math.cos(a), math.sin(a)
            r = min((s1 - s0) / 2 / max(abs(c), 1e-6), (t1 - t0) / 2 / max(abs(s), 1e-6))
            out.append((cx + c * r, cy + s * r))
            q = r * rng.uniform(.55, .93)
            inn.append((cx + c * q, cy + s * q))
        # The four corners must be part of the outer ring.
        ang = [math.atan2(y - cy, x - cx) % (2 * math.pi) for x, y in ((s0, t0), (s1, t0), (s1, t1), (s0, t1))]
        for a, p in zip(ang, ((s0, t0), (s1, t0), (s1, t1), (s0, t1))):
            i = int(np.argmin([abs((x - a + math.pi) % (2 * math.pi) - math.pi) for x in A]))
            out[i] = p
        w = lambda q, d=0.0: o + u * q[0] + UP * q[1] - n * d
        P = np.array([w(q) for q in out] + [w(q) for q in inn])
        I = []
        for i in range(k):
            j = (i + 1) % k
            I += [[i, j, k + j], [i, k + j, k + i]]
        N = np.cross(P[I[0][1]] - P[I[0][0]], P[I[0][2]] - P[I[0][0]])
        if N @ n < 0:
            I = [[a, c, b] for a, b, c in I]
        lm = np.array(out + inn)
        self.reg_of[len(self.g.parts)] = reg
        self.g.add(P, n, boxuv(P, np.broadcast_to(n, P.shape)), I, layer, tint, 'block', np.concatenate([np.full(k, .35), np.full(k, .95)]), lm)
        dp = .24
        for i in range(k):
            j = (i + 1) % k
            m0 = (inn[i][0] + rng.uniform(-.05, .05), inn[i][1] + rng.uniform(-.05, .05))
            self.g.quad(w(inn[i]), w(inn[j]), w(inn[j], dp), w(inn[i], dp), 'block', shade((1, 1, 1), rng.uniform(.6, .95)))
            if rng.random() < .3:
                a, b = np.array(inn[i]), np.array([cx, cy])
                d = (b - a) / np.linalg.norm(b - a)
                e = a + d * rng.uniform(.12, .4)
                self.g.tube([w(a, .1), w((a + e) / 2 + rng.uniform(-.03, .03, 2), .1 + rng.uniform(-.08, .08)), w(e, .1 + rng.uniform(-.2, .1))], .008, 4, 'rust')
        if room:
            # Shallow room: back wall, sides, floor and ceiling, all facing inwards.
            rs0, rs1, rt0, rt1, d = s0 - .5, s1 + .5, max(t0 - .15, .05), t1 + .25, 2.4
            f = lambda s, t, z: o + u * s + UP * t - n * z
            c = shade(hexc(0x9fae9d), 1.1)
            self.g.quad(f(rs0, rt0, d), f(rs1, rt0, d), f(rs1, rt1, d), f(rs0, rt1, d), 'plaster', c, layer2='burned', blend=[.7, .4, .8, .9])
            self.g.quad(f(rs0, rt0, dp), f(rs0, rt0, d), f(rs0, rt1, d), f(rs0, rt1, dp), 'plaster', c, layer2='burned', blend=.5)
            self.g.quad(f(rs1, rt0, d), f(rs1, rt0, dp), f(rs1, rt1, dp), f(rs1, rt1, d), 'plaster', c, layer2='burned', blend=.5)
            self.g.quad(f(rs0, rt0, dp), f(rs1, rt0, dp), f(rs1, rt0, d), f(rs0, rt0, d), 'debris')
            self.g.quad(f(rs0, rt1, d), f(rs1, rt1, d), f(rs1, rt1, dp), f(rs0, rt1, dp), 'concrete', layer2='burned', blend=.7)
            for i in range(9):
                q = f(rng.uniform(rs0 + .3, rs1 - .3), rt0 + .05, rng.uniform(.1, 1.4))
                chunk(rng, tuple(rng.uniform(.12, .42, 3)), ['concrete', 'block', 'render'][i % 3], (1, 1, 1), 9, 1, self.g, tuple(q))
        self.stains.append((reg, 'soot', cx, t1 - .1, (s1 - s0) * .75, 1.0))


CREAMS = [0xddcba6, 0xcdb184, 0xd3c19c, 0xcfab95, 0xaab796, 0xa8b9bd, 0xdcd5c5, 0xbcb4a5, 0xc49674, 0xd7c08e, 0xc9b9a4, 0xb9c3b3]
BANDS = [0x6f8a86, 0x7a6248, 0x8b8f7c, 0x9a6a4e, 0x5f7180, 0x6d6a60]


def style_of(b, rng):
    kind = b['kind']
    raw = rng.random() < (.3 if kind != 'shell' else .75)
    return dict(
        raw=raw, layer='plaster', tint=shade(hexc(CREAMS[rng.integers(0, len(CREAMS))]), rng.uniform(1.25, 1.5)),
        band=shade(hexc(BANDS[rng.integers(0, len(BANDS))]), 1.35) if rng.random() < .4 and not raw else None,
        layer2=['plaster_crack', 'block', 'plaster_broken', 'plaster_stain', 'block'][rng.integers(0, 5)],
        dmg=rng.uniform(-.14, .2) + (.15 if kind == 'shell' else 0), seed=b['seed'])


def main():
    c = City()
    rng = c.rng
    for b in M['buildings']:
        building(c, b, np.random.default_rng(b['seed'] % (2 ** 31)))
    walls(c)
    ground(c)
    props(c)
    cables(c)
    clutter(c)
    save(c)


def side_frame(b, side):
    u, n, yaw = SIDES[side]
    x0, z0, x1, z1 = b['x0'], b['z0'], b['x1'], b['z1']
    o = {'s': (x0, 0, z1), 'n': (x1, 0, z0), 'e': (x1, 0, z1), 'w': (x0, 0, z0)}[side]
    W = x1 - x0 if side in 'sn' else z1 - z0
    return np.array(o, float), np.array(u, float), np.array(n, float), yaw, W


def along(b, side, x, z):
    return {'s': x - b['x0'], 'n': b['x1'] - x, 'e': b['z1'] - z, 'w': z - b['z0']}[side]


def side_of(o):
    return {(0, 1): 's', (0, -1): 'n', (1, 0): 'e', (-1, 0): 'w'}[(o['nx'], o['nz'])]


def blocked_near(b, side, d=1.2):
    """True when another building stands right in front of this facade."""
    x0, z0, x1, z1 = b['x0'], b['z0'], b['x1'], b['z1']
    r = {'s': (x0, z1, x1, z1 + d), 'n': (x0, z0 - d, x1, z0), 'e': (x1, z0, x1 + d, z1), 'w': (x0 - d, z0, x0, z1)}[side]
    return any(o is not b and o['x0'] < r[2] and o['x1'] > r[0] and o['z0'] < r[3] and o['z1'] > r[1] for o in M['buildings'])


def building(c, b, rng):
    st = style_of(b, rng)
    kind, floors, h = b['kind'], b['floors'], b['h']
    shell = kind == 'shell'
    top = h if shell else h + PAR
    raw_infill = 'block' if rng.random() < .75 else 'render'
    blast_side = 'snew'[rng.integers(0, 4)] if kind in ('block', 'open') and floors >= 2 and rng.random() < .5 else ''
    laundry = 0
    for side in 'snew':
        o, u, n, yaw, W = side_frame(b, side)
        r = np.random.default_rng(b['seed'] % 99991 + ord(side))
        at = lambda s, t, d=0.0: o + u * s + UP * t + n * d
        holes, blasts = [], []
        tight = blocked_near(b, side)
        # Gap in the parapet where the outside stairs arrive.
        stair = b['stairs']
        if stair:
            sside = {('z', 1): 'w', ('z', -1): 'e', ('x', 1): 'n', ('x', -1): 's'}[(stair['axis'], stair['dir'])]
            if sside == side:
                gaps = [p for p in b['parapets']]
                tp = (stair['z1'] if stair['dir'] == 1 else stair['z0']) if stair['axis'] == 'z' else (stair['x1'] if stair['dir'] == 1 else stair['x0'])
                g0 = tp - 1.7 if stair['dir'] == 1 else tp
                q = [along(b, side, x, z) for x, z in (((b['x0'], g0), (b['x0'], g0 + 1.7)) if stair['axis'] == 'z' else ((g0, b['z0']), (g0 + 1.7, b['z0'])))]
                holes.append((max(0, min(q)), h, min(W, max(q)), h + PAR + .01))
        on_stairs = lambda s, t: False
        if stair and sside == side:
            a = [along(b, side, stair['x0'], stair['z0']), along(b, side, stair['x1'], stair['z1'])]
            a0, a1 = min(a), max(a)
            on_stairs = lambda s, t, a0=a0, a1=a1: a0 - .7 < s < a1 + .7
        # Ground floor openings that exist in the collision data.
        real = kind in ('open', 'shell')
        for q in b['openings']:
            if (q['nx'], q['nz']) == (0, 0) or side_of(q) != side:
                continue
            ss = sorted((along(b, side, q['x0'], q['z0']), along(b, side, q['x1'], q['z1'])))
            holes.append((ss[0], q['y0'], ss[1], q['y1']))
            mid = (ss[0] + ss[1]) / 2
            p = at(mid, q['y0'])
            if q['kind'] in ('locked', 'weak'):
                breach(c, q, p, yaw)
            elif q['door']:
                c.put('door_frame', *p, yaw)
                # The leaves move, the game draws them (src/client/render/doors.ts). These numbers stay drawn, everything after them keeps its place.
                if r.random() < .5:
                    r.integers(0, 3), r.uniform(-14, 10)
            else:
                c.put('win_bars' if r.random() < .45 else 'win_frame', *p, yaw)
                if r.random() < .3:
                    c.stains.append((None, 'soot', mid, q['y1'], 1.0, .9))
        # Balcony doors.
        balc = []
        for k in range(0, len(b['balconies']), 2):
            f, w = b['balconies'][k], b['balconies'][k + 1]
            sd = 's' if f['z0'] >= b['z1'] - .01 else 'n' if f['z1'] <= b['z0'] + .01 else 'e' if f['x0'] >= b['x1'] - .01 else 'w'
            if sd != side:
                continue
            a = sorted((along(b, side, f['x0'], f['z0']), along(b, side, f['x1'], f['z1'])))
            balc.append((a[0], a[1], f['y1'], f, w))
        # Regular bays.
        bays = max(1, int((W - .6) / 3))
        gap = W / bays
        n_floor0 = 1 if real else 0
        pat = ['win_slide', 'win_grille', 'win_shutter', 'win_half', 'win_bulge', 'win_open', 'win_curtain', 'win_broken', 'win_brick', 'win_board', None]
        base = np.array([5, 4, 3, 3, 2, 2, 1.5, 2, .5, .7, 1.6])
        fav = r.choice(11, p=base / base.sum())
        wide = 1.0 if gap < 2.4 else r.choice([1.0, 1.0, 1.25])
        for fl in range(n_floor0, floors):
            y = fl * FH
            for i in range(bays):
                mid = (i + .5) * gap
                if on_stairs(mid, y) and fl == 0:
                    continue
                bb = next((q for q in balc if q[0] - .1 < mid < q[1] + .1 and abs(q[2] - y) < .05), None)
                if bb:
                    # One door per balcony, windows in its other bays.
                    first = mid - gap < bb[0]
                    if first:
                        hw, hh = .85, 2.2
                        if gap < 1.9:
                            continue
                        hole = (mid - hw, y + .02, mid + hw, y + .02 + hh)
                        holes.append(hole)
                        c.put('door_balcony' if r.random() < .6 else 'door_balcony_shut', *at(mid, y + .02), yaw)
                        c.reveal(o, u, n, hole, .2, st['layer'], st['tint'], False)
                        continue
                if fl == 0 and kind == 'block':
                    q = r.random()
                    street = not tight
                    shops = max(abs(b['x0'] + b['x1']), abs(b['z0'] + b['z1'])) / 2 < 46
                    if street and q < (.34 if shops else .05) and gap > 2.75:
                        hole = (mid - 1.2, .02, mid + 1.2, 2.32)
                        holes.append(hole)
                        c.reveal(o, u, n, hole, .2, 'render', (1, 1, 1), False)
                        # Nothing behind the shutter: the house is sealed.
                        p = lambda s, t: at(s, t, -.198)
                        c.g.quad(p(hole[0], 0), p(hole[2], 0), p(hole[2], hole[3]), p(hole[0], hole[3]), 'burned', (.25, .25, .25))
                        c.put('shop_a' if r.random() < .55 else 'shop_b', *at(mid, .02, -.12), yaw)
                        if r.random() < .6:
                            c.put(f'awning_{r.integers(0, 5)}', *at(mid, 2.95, .01), yaw, (min(1, gap / 2.9), 1, 1))
                        continue
                    if q < .48 or (i == bays // 2 and not any(z[1] < .1 for z in holes)):
                        big = r.random() < .3 and gap > 2.3
                        nm = ['door_green', 'door_blue', 'door_brown', 'door_white'][r.integers(0, 4)]
                        hw, hh = (.85, 2.25) if big else (.525, 2.15)
                        hole = (mid - hw, .02, mid + hw, .02 + hh)
                        holes.append(hole)
                        c.reveal(o, u, n, hole, .2, st['layer'], st['tint'], False)
                        c.put(('big_' if big else '') + nm, *at(mid, .02), yaw)
                        if r.random() < .35 and not tight:
                            c.put('lamp', *at(mid, hh + .22), yaw)
                        continue
                # Burst wall on the chosen side.
                if side == blast_side and fl >= 1 and not blasts and not tight and gap > 2.6 and r.random() < .45 and min(b['x1'] - b['x0'], b['z1'] - b['z0']) > 6:
                    ww = min(gap - .5, r.uniform(2.0, 2.6))
                    hole = (mid - ww / 2, y + .35, mid + ww / 2, y + FH - .35)
                    holes.append(hole)
                    blasts.append(hole)
                    continue
                t = pat[fav] if r.random() < .55 else pat[r.choice(11, p=base / base.sum())]
                if t is None or (tight and r.random() < .35):
                    continue
                if fl == 0 and t in ('win_slide', 'win_open', 'win_curtain'):
                    t = 'win_grille'
                ws = wide if gap * .8 > WW * wide else 1.0
                sy = y + 1.0
                hole = (mid - WW * ws / 2, sy, mid + WW * ws / 2, sy + WH)
                if on_stairs(mid, y) and stair:
                    # Skip windows cut by the stair flight.
                    f = (mid - a0) / (a1 - a0) if (stair['dir'] == 1) == (side in 'wn') else 1 - (mid - a0) / (a1 - a0)
                    if -.25 < f < 1.25 and sy - .4 < max(0, min(1, f)) * h + .4:
                        continue
                holes.append(hole)
                c.reveal(o, u, n, hole, .2, st['layer'] if not st['raw'] else 'render', st['tint'] if not st['raw'] else (1, 1, 1))
                c.put(t, *at(mid, sy), yaw, (ws, 1, 1))
                c.stains.append((None, 'leak', mid, sy, WW * ws, r.uniform(.3, 1)))
                if t == 'win_broken' and r.random() < .5:
                    c.stains.append((None, 'soot', mid, sy + WH, WW, r.uniform(.6, 1)))
                if fl >= 1 and r.random() < .2 and not tight:
                    c.put('ac_box', *at(mid + (WW * ws / 2 + .5) * (1 if r.random() < .5 else -1), sy - .1), yaw)
                elif fl >= 1 and r.random() < .1 and not tight and laundry < 3:
                    laundry += 1
                    c.put(f'laundry_{r.integers(0, 3)}', *at(mid, sy - .1, .32), yaw, (.75, 1, 1))
        # Lintel and column lines of the raw frame.
        cs = [x for i in range(bays + 1) for x in (i * gap - .16, i * gap + .16)]
        ct = [y for k in range(floors + 1) for y in (k * FH - .32, k * FH + .02)] + ([1.15] if st['band'] is not None else []) + [h]

        def cells(s, t, st=st):
            if st['raw']:
                near_col = abs((s / gap) - round(s / gap)) * gap < .16
                k = t / FH
                beam = (math.ceil(k) * FH - t) < .32 and t < h + .1 or t > h + PAR - .001
                if near_col or beam:
                    return ('concrete', (1, 1, 1), 'plaster_stain')
                return (raw_infill, (1, 1, 1), 'render' if raw_infill == 'block' else 'block')
            if st['band'] is not None and t < 1.15:
                return ('plaster', st['band'], st['layer2'])
            return (st['layer'], st['tint'], st['layer2'])

        def blend(P, s, t, st=st):
            v = nz(P, .42) * 1.25 - .28 + st['dmg']
            v += np.clip(.34 - t * .3, 0, .34) + np.clip((t - top + .6) * .3, 0, .2)
            for hx in blasts:
                d = np.hypot(np.maximum(np.maximum(hx[0] - s, s - hx[2]), 0), np.maximum(np.maximum(hx[1] - t, t - hx[3]), 0))
                v += np.clip(.8 - d * .75, 0, .8)
            return v
        n_st = len(c.stains)
        reg = c.panel(o, u, UP, W, top, holes=holes, cells=cells, cuts=(cs if st['raw'] else [], ct), blend=blend, lip=(LIP,) * 4)
        for i in range(len(c.stains)):
            if c.stains[i][0] is None:
                c.stains[i] = (reg, *c.stains[i][1:])
        for i in range(max(1, int(W / 2.2))):
            c.stains.append((reg, 'drip', r.uniform(.2, W - .2), top - (0 if shell else PAR * .2), r.uniform(.12, .5), r.uniform(.3, 1)))
        for hx in blasts:
            c.blast(o, u, n, hx, reg, st['layer'] if not st['raw'] else raw_infill, st['tint'] if not st['raw'] else (1, 1, 1), b['seed'] % 9973 + int(hx[0] * 10))
            q = at((hx[0] + hx[2]) / 2, 0, .75)
            if not any(p['y'] == 0 and abs(p['x'] - q[0]) < 2.2 and abs(p['z'] - q[2]) < 2.2 for p in M['props']):
                c.put(f'heap_{r.integers(0, 2)}', *q, r.uniform(0, 360))
        if real:
            for hx in holes:
                if hx[1] < 2.5:
                    c.reveal(o, u, n, hx, .3, 'render', (1, 1, 1), hx[1] > .5)
        # Drain pipe and meters.
        if not tight and not shell:
            for s in ([.22] if r.random() < .6 else []) + ([W - .22] if r.random() < .4 else []):
                if not on_stairs(s, 0):
                    c.put('pipe', *at(s, 0), yaw, (1, (h + .2) / 3.1, 1), shade((1, 1, 1), r.uniform(.6, 1.1)))
            if r.random() < .5 and kind == 'block':
                s = r.uniform(.6, W - .6)
                if all(not (hx[0] - .3 < s < hx[2] + .3 and hx[1] < 2.2) for hx in holes) and not on_stairs(s, 0):
                    c.put('meter' if r.random() < .7 else 'powerbox', *at(s, 1.2), yaw)
        # Balconies.
        for a0_, a1_, y, f, w in balc:
            t = st['tint'] if not st['raw'] else (1, 1, 1)
            la = st['layer'] if not st['raw'] else 'concrete'
            solid = r.random() < .5
            # Floor and solid parapet have their outer faces on one plane.
            jf, jw = joints([f, w]) if solid else (None, None)
            c.box(f, 'concrete', (.95, .93, .9), {'s': 'n', 'n': 's', 'e': 'w', 'w': 'e'}[side], layer2='plaster_stain', blend=lambda P, s, t: nz(P, .8) * 1.2 - .2, k=.8, joints=jf)
            ln = a1_ - a0_
            if solid:
                c.box(w, la, t, 'd', layer2=st['layer2'], blend=lambda P, s, t: nz(P, .6) * 1.3 - .3 + st['dmg'], k=.8, joints=jw)
                for e in (a0_ + .05, a1_ - .05):
                    p = at(e, y, .52)
                    c.put('rail', *p, yaw + 90, (1.05, 1, 1))
            else:
                k = max(1, round(ln))
                for i in range(k):
                    c.put('rail', *at(a0_ + (i + .5) * ln / k, y, 1.09), yaw, (ln / k, 1, 1))
                for e in (a0_ + .02, a1_ - .02):
                    c.put('rail', *at(e, y, .54), yaw + 90, (1.08, 1, 1))
            q = r.random()
            m = (a0_ + a1_) / 2
            if q < .35:
                c.put(f'laundry_{r.integers(0, 3)}', *at(m, y + 2.2, 1.05), yaw, (min(1, ln / 2.5), 1, 1))
            elif q < .55:
                c.put('chair', *at(m + .4, y, .55), yaw + r.uniform(-60, 60))
            elif q < .75:
                c.put('gas', *at(a1_ - .4, y, .35), yaw)
            if r.random() < .35:
                c.put('dish', *at(a0_ + .35, y + .5, .9), yaw + r.uniform(-40, 40))
            if r.random() < .4:
                c.put('ac_box', *at(a1_ - .5, y + 1.75), yaw)
    interior(c, b, st, rng)
    if not shell:
        roof(c, b, st, rng)
        if b['stairs']:
            stairs(c, b, st)


def breach(c, q, p, yaw, h=None):
    """Removable panel in a finished hole. The game opens it, the light bake sees it closed."""
    i = next(k for k, e in enumerate(M['breaches']) if all(abs(e['box'][f] - q[f]) < 1e-6 for f in ('x0', 'z0', 'x1', 'z1')))
    c.dyn.append((len(c.inst), i))
    if q.get('kind') == 'locked':
        c.put('breach_door', *p, yaw)
        c.put('door_frame', *p, yaw)
    elif h is None:
        c.put('breach_wall', *p, yaw)
        c.put('breach_edge', *p, yaw)
    else:
        c.put('breach_wall', *p, yaw, (1, h / 2.28, .93))
        c.put('breach_edge_y', *p, yaw, (1, h / 2.28, .9))


def interior(c, b, st, rng):
    kind = b['kind']
    if kind not in ('open', 'shell'):
        return
    x0, z0, x1, z1 = b['x0'], b['z0'], b['x1'], b['z1']
    T = .3
    H = FH - .12 if kind == 'open' else FH
    low = shade(hexc(BANDS[rng.integers(0, len(BANDS))]), 1.5)
    up = shade(hexc(CREAMS[rng.integers(0, len(CREAMS))]), 1.4)
    dm = .0 if kind == 'open' else .2

    def cells(s, t):
        return ('plaster', low if t < 1.2 else up, 'plaster_crack')
    bl = lambda P, s, t: nz(P, .5) * 1.2 - .3 + dm + np.clip(.2 - t * .2, 0, .2)
    # The inner face of a wall runs the other way round. Faces overlap a little in the corners, so that no light shines through the seams.
    E = .015
    for side in 'snew':
        o, u, n, yaw, W = side_frame(b, side)
        holes = []
        for q in b['openings']:
            if (q['nx'], q['nz']) != (0, 0) and side_of(q) == side:
                ss = sorted((along(b, side, q['x0'], q['z0']), along(b, side, q['x1'], q['z1'])))
                holes.append((W - T - ss[1] + E, q['y0'], W - T - ss[0] + E, q['y1']))
        c.panel(o + u * (W - T + E) - n * T, -u, UP, W - 2 * T + 2 * E, H, cells=cells, cuts=((), (1.2,)), holes=holes, blend=bl)
    ix0, iz0, ix1, iz1 = x0 + T, z0 + T, x1 - T, z1 - T
    fl = 'tiles' if kind == 'open' and rng.random() < .65 else 'slab'
    c.panel((ix0 - E, .015, iz1 + E), (1, 0, 0), (0, 0, -1), ix1 - ix0 + 2 * E, iz1 - iz0 + 2 * E, fl, (1, 1, 1), 'debris' if kind == 'shell' else 'dirt', lambda P, s, t: nz(P, .6) * 1.5 - .45 + dm * 1.5, step=1.2)
    # Thresholds under the doors.
    for q in b['openings']:
        if q['door']:
            y = .023
            c.g.quad((q['x0'], y, q['z1']), (q['x1'], y, q['z1']), (q['x1'], y, q['z0']), (q['x0'], y, q['z0']), 'slab')
    if kind == 'open':
        c.panel((ix0 - E, H - .002, iz0 - E), (1, 0, 0), (0, 0, 1), ix1 - ix0 + 2 * E, iz1 - iz0 + 2 * E, 'concrete', (1, 1, 1), 'plaster_stain', lambda P, s, t: nz(P, .5) * 1.4 - .3)
    # Partition: two faces and its doorway.
    inner = [q for q in b['openings'] if (q['nx'], q['nz']) == (0, 0)]
    for q in inner:
        ax = 'z' if q['x1'] - q['x0'] < .3 else 'x'
        if ax == 'z':
            a, b0, b1 = iz0, q['x0'], q['x1']
            W = iz1 - iz0
            h1 = (q['z0'] - a, 0, q['z1'] - a, q['y1'])
            c.panel((b0, 0, iz0), (0, 0, 1), UP, W, H, cells=cells, cuts=((), (1.2,)), holes=[h1], blend=bl)
            h2 = (W - h1[2], 0, W - h1[0], q['y1'])
            c.panel((b1, 0, iz1), (0, 0, -1), UP, W, H, cells=cells, cuts=((), (1.2,)), holes=[h2], blend=bl)
            c.reveal((b1, 0, iz1), (0, 0, -1), (1, 0, 0), h2, .18, 'plaster', up, False)
        else:
            a, b0, b1 = ix0, q['z0'], q['z1']
            W = ix1 - ix0
            h1 = (q['x0'] - a, 0, q['x1'] - a, q['y1'])
            c.panel((ix0, 0, b1), (1, 0, 0), UP, W, H, cells=cells, cuts=((), (1.2,)), holes=[h1], blend=bl)
            h2 = (W - h1[2], 0, W - h1[0], q['y1'])
            c.panel((ix1, 0, b0), (-1, 0, 0), UP, W, H, cells=cells, cuts=((), (1.2,)), holes=[h2], blend=bl)
            c.reveal((ix0, 0, b1), (1, 0, 0), (0, 0, 1), h1, .18, 'plaster', up, False)
    # Ends of the partitions: where one stands behind a window or a door, the eye would look into it.
    for q in inner:
        if q['x1'] - q['x0'] < .3:
            for z, s in ((iz0, 1), (iz1, -1)):
                a, e = (q['x1'], q['x0']) if s > 0 else (q['x0'], q['x1'])
                for y0, y1, t in ((0, 1.2, low), (1.2, H, up)):
                    c.g.quad((a, y0, z), (e, y0, z), (e, y1, z), (a, y1, z), 'plaster', t)
        else:
            for x, s in ((ix0, 1), (ix1, -1)):
                a, e = (q['z0'], q['z1']) if s > 0 else (q['z1'], q['z0'])
                for y0, y1, t in ((0, 1.2, low), (1.2, H, up)):
                    c.g.quad((x, y0, a), (x, y0, e), (x, y1, e), (x, y1, a), 'plaster', t)
    if kind == 'open':
        r = np.random.default_rng(b['seed'] % 7919)
        for cx, cz in (((ix0 * 3 + ix1) / 4, (iz0 + iz1) / 2), ((ix0 + ix1 * 3) / 4, (iz0 + iz1) / 2)) if ix1 - ix0 >= iz1 - iz0 else (((ix0 + ix1) / 2, (iz0 * 3 + iz1) / 4), ((ix0 + ix1) / 2, (iz0 + iz1 * 3) / 4)):
            c.put('light', cx, H - .03, cz, 90 * r.integers(0, 2))
        for i in range(int((ix1 - ix0) * (iz1 - iz0) / 6)):
            x, z = r.uniform(ix0 + .2, ix1 - .2), r.uniform(iz0 + .2, iz1 - .2)
            c.put(f'stone_{r.integers(0, 6)}', x, .04, z, r.uniform(0, 360), r.uniform(.25, .8))
        wl = [('s', iz1), ('n', iz0)]
        for i in range(r.integers(2, 6)):
            sd = 'snew'[r.integers(0, 4)]
            x, z = (r.uniform(ix0 + .4, ix1 - .4), iz1 - .24 if sd == 's' else iz0 + .24) if sd in 'sn' else (ix1 - .24 if sd == 'e' else ix0 + .24, r.uniform(iz0 + .4, iz1 - .4))
            if any(q['door'] and q['x0'] - 1 < x < q['x1'] + 1 and q['z0'] - 1 < z < q['z1'] + 1 for q in b['openings']) or prop_at(x, z, .3):
                continue
            c.put(['box', 'plastic_crate', 'tub', 'jerrycan', 'gas', 'trashbag', 'chair', 'box'][r.integers(0, 8)], x, .015, z, r.uniform(0, 360))
    else:
        # Top of the ruined walls and the surviving part of the roof slab.
        r = np.random.default_rng(b['seed'] % 7919)
        for q in b['walls'][:-1]:
            if q['y1'] > FH - .05:
                # The pieces of a wall lie in one line and share their corners.
                wide = q['x1'] - q['x0'] > q['z1'] - q['z0']
                c.box(q, 'block', skip='snewd', layer2='debris', blend=lambda P, s, t: P[:, 0] * 0 + .5, k=.7, joints={'u': dict(lip=(0, 0, LIP, LIP) if wide else (LIP, LIP, 0, 0))})
        s = b['walls'][-1]
        cut = s['z1']
        c.panel((s['x0'], s['y1'], cut), (1, 0, 0), (0, 0, -1), s['x1'] - s['x0'], cut - s['z0'], 'render', (1, 1, 1), 'debris', lambda P, a, t: nz(P, .5) * 1.5 - .25)
        c.panel((s['x0'], s['y0'], s['z0']), (1, 0, 0), (0, 0, 1), s['x1'] - s['x0'], cut - s['z0'], 'concrete', (1, 1, 1), 'plaster_stain', lambda P, a, t: nz(P, .5) * 1.4 - .3)
        for sd in 'new':
            o, u, n, yaw, W = side_frame({**b, 'z1': cut}, sd)
            c.panel(o + UP * s['y0'], u, UP, W, s['y1'] - s['y0'], 'concrete', k=.7)
        # Broken edge with hanging reinforcement.
        n_ = int((s['x1'] - s['x0']) / .45)
        e = cut + np.maximum(np.concatenate([[0], r.uniform(-.05, .4, n_ - 1), [0]]), .006)
        xs = np.linspace(s['x0'], s['x1'], n_ + 1)
        for i in range(n_):
            y0, y1 = s['y0'], s['y1']
            c.g.quad((xs[i], y0, e[i]), (xs[i + 1], y0, e[i + 1]), (xs[i + 1], y1, e[i + 1]), (xs[i], y1, e[i]), 'block')
            c.g.quad((xs[i], y1, e[i]), (xs[i + 1], y1, e[i + 1]), (xs[i + 1], y1, cut), (xs[i], y1, cut), 'render')
            c.g.quad((xs[i], y0, cut), (xs[i + 1], y0, cut), (xs[i + 1], y0, e[i + 1]), (xs[i], y0, e[i]), 'concrete')
            if r.random() < .6:
                x = xs[i] + .2
                l_ = r.uniform(.3, 1.1)
                c.g.tube([(x, y0 + .12, e[i]), (x + r.uniform(-.1, .1), y0 + .1, e[i] + l_ * .5), (x + r.uniform(-.2, .2), y0 - r.uniform(0, .6), e[i] + l_)], .009, 4, 'rust')
        for i in range(int((x1 - x0) * (z1 - z0) / 5)):
            x, z = r.uniform(ix0 + .3, ix1 - .3), r.uniform(iz0 + .3, iz1 - .3)
            c.put(f'stone_{r.integers(0, 6)}', x, .04, z, r.uniform(0, 360), r.uniform(.4, 1.3))
        for i in range(3):
            x = [ix0 + .75, ix1 - .75][r.integers(0, 2)]
            z = r.uniform(cut, iz1 - .8)
            if not any(q['door'] and q['x0'] - 1.4 < x < q['x1'] + 1.4 and q['z0'] - 1.4 < z < q['z1'] + 1.4 for q in b['openings']) and iz1 - .8 > cut:
                c.put(f'heap_{r.integers(0, 2)}', x, 0, z, r.uniform(0, 360))


def prop_at(x, z, pad=0.0):
    for p in M['props']:
        if p['y'] != 0:
            continue
        w, _, d = M['PROP_SIZE'][p['k']]
        if p['r']:
            w, d = d, w
        if abs(x - p['x']) < w / 2 + pad and abs(z - p['z']) < d / 2 + pad:
            return True
    return False


def roof(c, b, st, rng):
    x0, z0, x1, z1, h = b['x0'], b['z0'], b['x1'], b['z1'], b['h']
    r = np.random.default_rng(b['seed'] % 6007)
    la = ['render', 'bitumen', 'slab'][r.integers(0, 3)]
    c.panel((x0 + .25, h + .005, z1 - .25), (1, 0, 0), (0, 0, -1), x1 - x0 - .5, z1 - z0 - .5, la, (1, 1, 1), 'dirt', lambda P, s, t: nz(P, .35) * 1.5 - .3, step=2.2, lip=(.02,) * 4)
    for p, joint in zip(b['parapets'], joints(b['parapets'])):
        # The outer face belongs to the facade.
        skip = 'd' + ('w' if p['x0'] <= x0 + .01 else '') + ('e' if p['x1'] >= x1 - .01 else '') + ('n' if p['z0'] <= z0 + .01 else '') + ('s' if p['z1'] >= z1 - .01 else '')
        c.box(p, 'render' if st['raw'] else 'plaster', (1, 1, 1) if st['raw'] else shade(st['tint'], .9), skip, layer2='plaster_stain', blend=lambda P, s, t: nz(P, .6) * 1.4 - .2, k=.7, step=2.2, joints=joint)
    if r.random() < .55 and x1 - x0 > 6 and z1 - z0 > 6:
        for x in np.linspace(x0 + .25, x1 - .25, max(2, round((x1 - x0) / 4) + 1)):
            for z in np.linspace(z0 + .25, z1 - .25, max(2, round((z1 - z0) / 4) + 1)):
                edge = x < x0 + .3 or x > x1 - .3 or z < z0 + .3 or z > z1 - .3
                s = b['stairs']
                if edge and not (s and s['x0'] - 2 < x < s['x1'] + 2 and s['z0'] - 2 < z < s['z1'] + 2):
                    c.put('column', x, h + PAR - .05, z, r.uniform(-3, 3))
    for i in range(r.integers(0, 3)):
        c.put('dish', r.uniform(x0 + .5, x1 - .5), h + PAR - .02, [z0 + .12, z1 - .12][r.integers(0, 2)], r.uniform(120, 240))
    if r.random() < .5:
        c.put('antenna', r.uniform(x0 + 1, x1 - 1), h, z0 + .5, r.uniform(0, 180))
    if r.random() < .45 and x1 - x0 > 6:
        c.put('solar', x1 - 2.2, h, z1 - 1.8, 180)
    if r.random() < .5:
        c.put(f'laundry_{r.integers(0, 3)}', (x0 + x1) / 2 + r.uniform(-1, 1), h + 1.7, z1 - .9, 0)


def stairs(c, b, st):
    s = b['stairs']
    R, N = M['STEP_RISE'], M['STEP_RUN']
    n = s['steps']
    run = n * N
    W = 1.15
    # Local frame: a along the climb, w across it, away from the building wall.
    if s['axis'] == 'z':
        a = np.array([0, 0, s['dir']], float)
        out = np.array([-1.0 if s['x1'] <= b['x0'] + .01 else 1.0, 0, 0])
        o = np.array([b['x0'] if out[0] < 0 else b['x1'], 0, s['z0'] if s['dir'] == 1 else s['z1']])
    else:
        a = np.array([s['dir'], 0, 0], float)
        out = np.array([0, 0, -1.0 if s['z1'] <= b['z0'] + .01 else 1.0])
        o = np.array([s['x0'] if s['dir'] == 1 else s['x1'], 0, b['z0'] if out[2] < 0 else b['z1']])
    flip = np.cross(out, a)[1] < 0
    tr, sd, ri = c.region(run, W, 1.2), c.region(run, n * R, .8), c.region(n * R, W, 1.0)
    t = st['tint'] if not st['raw'] else (1, 1, 1)

    def quad(p, lm, layer, tint, reg, l2, bl):
        if flip:
            p, lm = p[::-1], lm[::-1]
        c.reg_of[len(c.g.parts)] = reg
        c.g.quad(*p, layer, tint, layer2=l2, blend=bl, lm=lm)
    for i in range(n):
        y0, y1 = i * R, (i + 1) * R
        p = o + a * i * N
        q = p + a * N
        f = W * out
        d = nz([p], .7)[0] * .9
        quad([p + UP * y1, q + UP * y1, q + UP * y1 + f, p + UP * y1 + f][::-1], [(i * N, 0), (i * N + N, 0), (i * N + N, W), (i * N, W)][::-1], 'slab', (1.1, 1.08, 1.05), tr, 'dirt', [d, d, d + .2, d + .2])
        quad([p + UP * y0 + f, p + UP * y0, p + UP * y1, p + UP * y1 + f][::-1], [(y0, W), (y0, 0), (y1, 0), (y1, W)][::-1], 'concrete', (1, 1, 1), ri, 'dirt', .3)
        # Side of this step. It has a corner where the step below ends, so that both share the same edge.
        s0 = i * N
        k = 5 if i else 4
        I = np.array([[0, 1, 4], [4, 1, 2], [4, 2, 3]] if i else [[0, 1, 2], [0, 2, 3]])
        c.reg_of[len(c.g.parts)] = sd
        P = np.array([p + f, q + f, q + f + UP * y1, p + f + UP * y1, p + f + UP * y0])[:k]
        c.g.add(P, out, boxuv(P, np.broadcast_to(out, P.shape)), I[:, ::-1] if flip else I, 'plaster' if not st['raw'] else 'block', t, st['layer2'], np.array([.6, .6, .3, .3, .5])[:k],
                np.array([(s0, 0), (s0 + N, 0), (s0 + N, y1), (s0, y1), (s0, y0)])[:k])
    # Back of the flight.
    e = o + a * run
    top = n * R
    quad([e, e + W * out, e + W * out + UP * top, e + UP * top][::-1], [(0, 0), (W, 0), (W, top), (0, top)][::-1], 'block', (1, 1, 1), c.region(W, top, .6), 'render', .4)
    # Pipe railing on the open side.
    off = out * (W - .05)
    for i in range(0, n + 1, 4):
        p = o + a * (min(i + .5, n - .5) * N) + off + UP * (min(i + 1, n) * R)
        c.g.tube([p, p + UP * .9], .018, 5, 'rust')
    p0, p1 = o + a * .5 * N + off + UP * (R + .9), o + a * (n - .5) * N + off + UP * (n * R + .9)
    c.g.tube([p0, p1], .02, 6, 'rust')
    c.g.tube([p0 - UP * .42, p1 - UP * .42], .014, 5, 'rust')


def joints(boxes, houses=()):
    """Where two boxes have a face on the same plane, one of them must give way: the larger face stays, the other gets a hole.
    Otherwise both are drawn at the same depth and the picture jumps between them. Facades of houses always stay.
    Returns for every box: face -> what panel() needs (holes, cuts, lip, seams)."""
    def rect(b, f):
        # Plane, then the extent in the axes of the panel: horizontal and vertical (or z for the top).
        if f == 'u':
            return b['y1'], b['x0'], b['x1'], b['z0'], b['z1']
        a, e = ('x', 'z') if f in 'sn' else ('z', 'x')
        return b[e + ('1' if f in 'se' else '0')], b[a + '0'], b[a + '1'], b['y0'], b['y1']

    def local(b, f, q):
        # A rectangle in the coordinates of the panel that box() makes for this face.
        _, a0, a1, t0, t1 = rect(b, f)
        s = (q[0] - a0, q[1] - a0) if f in 'swu' else (a1 - q[1], a1 - q[0])
        t = (t1 - q[3], t1 - q[2]) if f == 'u' else (q[2] - t0, q[3] - t0)
        return s[0], t[0], s[1], t[1]

    def give(i, f, o):
        # Face f of box i ends where the rectangle o of the other one begins.
        r = rect(boxes[i], f)
        w, d = r[2] - r[1], r[4] - r[3]
        h = local(boxes[i], f, o)
        e = out[i].setdefault(f, dict(holes=[], cuts=([], []), lip=[LIP] * 4, seams=[]))
        if min(h[2] - h[0], h[3] - h[1]) > .001:
            e['holes'].append((h[0] - LIP, h[1] - LIP, h[2] + LIP, h[3] + LIP))
        t0, t1, s0, s1 = max(h[1], 0), min(h[3], d), max(h[0], 0), min(h[2], w)
        for k, at, size in ((0, h[2], w), (1, h[0], w)):
            # Border on the left or right side of what remains.
            if (-.004, .004)[k] < at < size + (-.004, .004)[k] and t1 - t0 > .004:
                e['seams'].append((at - .01, t0, at + .01, t1))
                if abs(at - (0 if k == 0 else size)) < .004:
                    e['lip'][k] = -LIP
        for k, at, size in ((2, h[3], d), (3, h[1], d)):
            if (-.004, .004)[k - 2] < at < size + (-.004, .004)[k - 2] and s1 - s0 > .004:
                e['seams'].append((s0, at - .01, s1, at + .01))
                if abs(at - (0 if k == 2 else size)) < .004:
                    e['lip'][k] = -LIP
    out = [{} for _ in boxes]
    area = lambda r: round((r[2] - r[1]) * (r[4] - r[3]), 6)
    for i, a in enumerate(boxes):
        for j, b in [*((j, boxes[j]) for j in range(i)), *((-1, h) for h in houses)]:
            if a['x0'] > b['x1'] + .01 or b['x0'] > a['x1'] + .01 or a['z0'] > b['z1'] + .01 or b['z0'] > a['z1'] + .01:
                continue
            for f in 'snewu':
                p, q = rect(a, f), rect(b, f)
                o = (max(p[1], q[1]), min(p[2], q[2]), max(p[3], q[3]), min(p[4], q[4]))
                if abs(p[0] - q[0]) > .003 or min(o[1] - o[0], o[3] - o[2]) < -.004 or max(o[1] - o[0], o[3] - o[2]) < .004:
                    continue
                give(*((i, f, o) if j < 0 or area(p) <= area(q) else (j, f, o)))
    # Faces reach a little over their edges, so that corners are closed. In the middle of another box's face that would show as a thin dark line.
    for i, a in enumerate(boxes):
        for f, sides in EDGES.items():
            flat = 'y1' if f == 'u' else {'s': 'z1', 'n': 'z0', 'e': 'x1', 'w': 'x0'}[f]
            for k, side in enumerate(sides):
                if side == 'y0':
                    continue
                along = next(c for c in 'xyz' if c not in (flat[0], side[0]))
                size, hidden = a[along + '1'] - a[along + '0'], 0
                for j, b in [*enumerate(boxes), *((-1, h) for h in houses)]:
                    if j == i or abs(a[side] - b[side]) > .003 or not b[flat[0] + '0'] + .004 < a[flat] < b[flat[0] + '1'] - .004:
                        continue
                    hidden += max(0, min(a[along + '1'], b[along + '1']) - max(a[along + '0'], b[along + '0']))
                if hidden > .004:
                    e = out[i].setdefault(f, dict(holes=[], cuts=([], []), lip=[LIP] * 4, seams=[]))
                    e['lip'][k] = -LIP if hidden > size - .02 else 0
    return out


# The edges of every face in the order of panel(): start and end of u, start and end of v.
EDGES = dict(s=('x0', 'x1', 'y0', 'y1'), n=('x1', 'x0', 'y0', 'y1'), e=('z1', 'z0', 'y0', 'y1'), w=('z0', 'z1', 'y0', 'y1'), u=('x0', 'x1', 'z1', 'z0'))


def trimmed(slabs):
    """Coping stones of two walls that meet: the later one ends where the first one lies."""
    out = []
    for x0, y0, z0, x1, y1, z1, ax, t in slabs:
        for p in out:
            if abs(p[4] - y1) > .03 or min(p[3], x1) - max(p[0], x0) < .001 or min(p[5], z1) - max(p[2], z0) < .001:
                continue
            if ax:
                x0, x1 = (x0, p[0] - .012) if p[0] - x0 >= x1 - p[3] else (p[3] + .012, x1)
            else:
                z0, z1 = (z0, p[2] - .012) if p[2] - z0 >= z1 - p[5] else (p[5] + .012, z1)
        if min(x1 - x0, z1 - z0) > .09:
            out.append((x0, y0, z0, x1, y1, z1, ax, t))
    return out


def walls(c):
    r = np.random.default_rng(3)
    slabs, meet = [], joints(M['yardWalls'], [dict(b, y0=0, y1=b['h'] + (0 if b['kind'] == 'shell' else PAR)) for b in M['buildings']])
    for w, joint in zip(M['yardWalls'], meet):
        dx, dz = w['x1'] - w['x0'], w['z1'] - w['z0']
        h = w['y1']
        cx, cz = (w['x0'] + w['x1']) / 2, (w['z0'] + w['z1']) / 2
        raw = r.random() < .55
        t = (1, 1, 1) if raw else shade(hexc(CREAMS[r.integers(0, len(CREAMS))]), 1.35)
        la = 'block' if raw else 'plaster'
        l2 = 'render' if raw else ['plaster_crack', 'block'][r.integers(0, 2)]
        c.box(w, la, t, 'd', layer2=l2, blend=lambda P, s, t: nz(P, .45) * 1.4 - .3 + np.clip(.3 - P[:, 1] * .3, 0, .3), k=.8, joints=joint)
        # Coping with gaps.
        ln = max(dx, dz)
        k = int(ln / .8)
        for i in range(k):
            if r.random() < .16:
                continue
            q = -ln / 2 + (i + .5) * ln / k
            x, z = (cx + q, cz) if dx > dz else (cx, cz + q)
            s = (ln / k * .97 / 2, .035, .19) if dx > dz else (.19, .035, ln / k * .97 / 2)
            slabs.append((x - s[0], h - .005, z - s[2], x + s[0], h + .065, z + s[2], dx > dz, shade((1, 1, 1), r.uniform(.8, 1.1))))
    # They reach over the wall, so their underside is seen from below.
    for *b, _, t in trimmed(slabs):
        c.g.box(*b, 'concrete', t)
    for q in M['breaches']:
        b = q['box']
        if q['kind'] == 'WALL' and b['y1'] < 2.2:
            side = side_of(q)
            u, n, yaw = SIDES[side]
            x, z = (b['x0'] + b['x1']) / 2, (b['z0'] + b['z1']) / 2
            # Origin on the outer plane of the wall.
            p = (b['x1'] if side == 'e' else b['x0'] if side == 'w' else x, 0, b['z1'] if side == 's' else b['z0'] if side == 'n' else z)
            breach(c, b, p, yaw, b['y1'])


def ground(c):
    """Ground of the village in one region: cells of 2.5 m, refined to 0.5 m where sand has piled up. Its layers come from the splat image."""
    n = int(4 * HALF)
    H = np.zeros((n + 1, n + 1))
    for ix, iz, h in M['sand']:
        H[iz, ix] = h / 1000
    gz_, gx_ = np.gradient(H, .5)
    N = np.stack([-gx_, np.ones_like(H), -gz_], -1)
    N /= np.linalg.norm(N, axis=2, keepdims=True)
    c.ground_region = c.region(2 * HALF, 2 * HALF, 1.0)
    idx = -np.ones((n + 1, n + 1), int)
    V, I = [], []

    def vert(iz, ix):
        if idx[iz, ix] < 0:
            idx[iz, ix] = len(V)
            V.append((iz, ix))
        return idx[iz, ix]
    for z in range(0, n, 5):
        for x in range(0, n, 5):
            fine = H[z:z + 6, x:x + 6].any()
            for sz in range(5 if fine else 1):
                for sx in range(5 if fine else 1):
                    k = 1 if fine else 5
                    a, b, d, e = vert(z + sz, x + sx), vert(z + sz, x + sx + k), vert(z + sz + k, x + sx), vert(z + sz + k, x + sx + k)
                    # Same diagonal as src/shared/terrain.ts.
                    I += [[a, d, b], [b, d, e]]
    V = np.array(V)
    P = np.stack([V[:, 1] * .5 - HALF, H[V[:, 0], V[:, 1]], V[:, 0] * .5 - HALF], 1)
    c.reg_of[len(c.g.parts)] = c.ground_region
    c.g.add(P, N[V[:, 0], V[:, 1]], P[:, [0, 2]], I, 255, lm=np.stack([P[:, 0] + HALF, HALF - P[:, 2]], 1))
    # Kerbs along the paved streets near the square.
    r = np.random.default_rng(12)

    def inside(x, z, L_):
        return any(s['x0'] - .3 < x < s['x1'] + .3 and s['z0'] - .3 < z < s['z1'] + .3 for s in L_)
    for s in M['streets']:
        if s['kind'] != 'asphalt':
            continue
        ax = 'z' if s['z1'] - s['z0'] > s['x1'] - s['x0'] else 'x'
        other = [q for q in M['streets'] if q is not s] + [M['square']]
        for e in ((s['x0'], s['x1']) if ax == 'z' else (s['z0'], s['z1'])):
            a, b = (s['z0'], s['z1']) if ax == 'z' else (s['x0'], s['x1'])
            t = a + .5
            while t < b:
                x, z = (e, t) if ax == 'z' else (t, e)
                if not inside(x, z, other) and r.random() < np.clip(1.25 - abs(t) / 90, 0, .92) and H[int(round((z + HALF) * 2)), int(round((x + HALF) * 2))] < .03:
                    if not any(q['x0'] - .1 < x < q['x1'] + .1 and q['z0'] - .1 < z < q['z1'] + .1 for q in M['buildings']):
                        c.put('curb', x, r.uniform(-.02, .005), z, (90 if ax == 'z' else 0) + r.uniform(-1.5, 1.5), (.98, 1, 1), shade((1, 1, 1), r.uniform(.75, 1.1)))
                t += 1.0


def props(c):
    r = np.random.default_rng(21)
    for p in M['props']:
        k, x, y, z, v = p['k'], p['x'], p['y'], p['z'], p['v']
        yaw = 90 * p['r']
        flip = 180 * (int(v * 97) % 2)
        w, h, d = M['PROP_SIZE'][k]
        near = lambda j=1.0: r.uniform(-j, j)
        if k in ('tree', 'palm'):
            c.put(f'{k}_{int(v * 3)}', x, y, z, v * 360, .85 + (v * 7 % 1) * .4)
        elif k == 'car':
            c.put(['car', 'sedan_a', 'sedan_b', 'sedan_c'][int(v * 4)], x, y, z, yaw + flip + near(2))
        elif k == 'wreck':
            c.put('wreck_a' if v < .7 else 'wreck_van', x, y, z, yaw + flip + near(3))
        elif k == 'van':
            c.put('van_a' if v < .5 else 'van_b', x, y, z, yaw + flip + near(2))
        elif k == 'barrier':
            c.put('barrier_a' if v < .55 else 'barrier_b', x, y, z, yaw + near(3))
        elif k == 'sandbags':
            c.put(f'sandbags_{int(v * 2)}', x, y, z, yaw + flip)
        elif k == 'dumpster':
            c.put(k, x, y, z, yaw + flip + near(3), 1, hexc([0x57704f, 0x4a6078, 0x7c6a52][int(v * 3)]))
        elif k == 'crate':
            stack = [('crate_a', 0, -.24, .0), ('crate_a', 0, .3, .02), ('crate_b', .5, .02, 0), ('crate_c', .5, -.1, 90), ('crate_d', .92, 0, 12)] if v < .5 else [('crate_b', 0, -.26, 0), ('crate_b', 0, .27, 3), ('crate_d', .44, -.2, 4), ('crate_d', .44, .3, -5), ('crate_c', .86, 0, 20)]
            yy = [0, 0, .5, .5, .94] if v < .5 else [0, 0, .44, .44, .86]
            for (nm, _, off, a), y_ in zip(stack, yy):
                if v < .5 and nm == 'crate_a':
                    c.put(nm, x + off, y + y_, z, yaw + a)
                else:
                    c.put(nm, x, y + y_, z + off, yaw + a + near(2))
        elif k == 'rubble':
            c.put(f'rubble_{int(v * 3)}', x, y, z, yaw + flip)
        elif k == 'pole':
            c.put('pole', x, y, z, 90 * (int(v * 2)))
        elif k == 'stall':
            c.put(f'stall_{int(v * 4)}', x, y, z, yaw + flip)
        elif k == 'tank':
            c.put('tank', x, y, z, v * 360, 1, [(.07, .07, .075), (1.05, 1.0, .92), (.07, .07, .075), (.25, .36, .5)][int(v * 4)])
        elif k == 'headhouse':
            headhouse(c, x, y, z, w, h, d, v)
        elif k == 'ac':
            c.put('ac' if v < .5 else 'ac_rust', x, y, z, 90 * int(v * 4))
        elif k == 'barrel':
            c.put(['barrel_a', 'barrel_b', 'barrel_c'][int(v * 3)], x, y, z, v * 360)
        elif k == 'tires':
            for sx, sz, n in ((-.28, -.26, 4), (.3, -.2, 3), (0, .3, 4)):
                for i in range(n):
                    c.put('tire', x + sx + near(.03), y + i * .165 + .085, z + sz + near(.03), near(180), 1, pitch=90)
        elif k == 'table':
            c.put('table', x, y, z, yaw)
            c.put(['radio', 'tv', 'box'][int(v * 3)], x + near(.25), y + .8, z, yaw + near(25))
            c.put('chair', x + near(.2), y, z + (.62 if v < .5 else -.62), 0 if v > .5 else 180)
        elif k == 'shelf':
            c.put('shelf', x, y, z, yaw)
            for i, sy in enumerate((.08, .62, 1.17, 1.72)):
                for q in (-.3, .22):
                    if r.random() < .75:
                        c.put(['box', 'plastic_crate', 'ammobox', 'jerrycan', 'tub'][r.integers(0, 5)], x + q, y + sy, z, 90 + near(12), .8 if sy < 1.7 else .7)
        elif k == 'generator':
            c.put('generator', x, y, z, yaw)
        elif k == 'twall':
            c.put(k, x, y, z, yaw + flip + near(.8), 1, shade((1, 1, 1), r.uniform(.86, 1.08)))
        elif k == 'boulder':
            c.put(k, x, y - .06, z, yaw + flip + near(8), 1, shade((1.12, 1.0, .82), r.uniform(.85, 1.1)))
        elif k == 'utility':
            c.put('utility_a' if v < .7 else 'utility_b', x, y, z, yaw)
        elif k == 'bed':
            c.put('bed', x, y, z, yaw)
            c.g.box(x - .43, y + .42, z - .93, x + .43, y + .56, z + .93, 'cloth', hexc(0x8d8069), 'd')
        else:
            c.put(k, x, y, z, yaw)


def headhouse(c, x, y, z, w, h, d, v):
    q = dict(x0=x - w / 2, x1=x + w / 2, y0=y, y1=y + h, z0=z - d / 2, z1=z + d / 2)
    r = np.random.default_rng(int(v * 1e6))
    raw = r.random() < .45
    t = (1, 1, 1) if raw else shade(hexc(CREAMS[r.integers(0, len(CREAMS))]), 1.35)
    la = 'block' if raw else 'plaster'
    bl = lambda P, s, t_: nz(P, .5) * 1.4 - .25 + np.clip(.2 - t_ * .3, 0, .2)
    side = 'snew'[int(v * 4)]
    hs = dict(b=0)
    for sd in 'snew':
        o, u, n, yaw, W = side_frame(q, sd)
        o = o + UP * y
        holes = []
        if sd == side:
            holes = [(W / 2 - .525, .02, W / 2 + .525, 2.17)]
            c.put(['door_green', 'door_blue', 'door_brown', 'door_white'][r.integers(0, 4)], *(o + u * W / 2 + UP * .02), yaw)
            c.reveal(o, u, n, holes[0], .2, la, t, False)
        c.panel(o, u, UP, W, h, la, t, 'render' if raw else 'plaster_crack', bl, holes=holes, k=.7)
    c.box(q, 'render', (1, 1, 1), 'snewd', layer2='dirt', blend=lambda P, s, t_: nz(P, .5) * 1.4 - .2, k=.7)
    c.g.box(q['x0'] - .08, q['y1'] - .12, q['z0'] - .08, q['x1'] + .08, q['y1'] + .03, q['z1'] + .08, 'concrete', (1, 1, 1))


def cables(c):
    r = np.random.default_rng(31)
    poles = [p for p in M['props'] if p['k'] == 'pole']

    def wire(a, b, sag, rad=.011, n=9):
        a, b = np.array(a), np.array(b)
        t = np.linspace(0, 1, n)[:, None]
        P = a + (b - a) * t
        P[:, 1] -= (4 * t * (1 - t))[:, 0] * sag
        c.g.tube(P, rad, 3, 'plastic', (.05, .05, .05))
    for i, p in enumerate(poles):
        for q in poles[i + 1:]:
            dx, dz = abs(p['x'] - q['x']), abs(p['z'] - q['z'])
            if (dx < 4 and 20 < dz < 36) or (dz < 6 and 25 < dx < 37):
                for k in range(3):
                    o = (k - 1) * .5
                    wire((p['x'] + (o if dx < 4 else 0), 7.72 - (k == 1) * .1, p['z'] + (o if dz < 6 else 0)), (q['x'] + (o if dx < 4 else 0), 7.72 - (k == 1) * .1, q['z'] + (o if dz < 6 else 0)), r.uniform(.6, 1.1))
        # Service drops to the nearest roofs.
        bs = sorted((b for b in M['buildings'] if b['floors'] >= 2), key=lambda b: (max(b['x0'] - p['x'], p['x'] - b['x1'], 0)) ** 2 + (max(b['z0'] - p['z'], p['z'] - b['z1'], 0)) ** 2)[:4]
        for b in bs:
            for k in range(r.integers(1, 3)):
                x, z = np.clip(p['x'] + r.uniform(-4, 4), b['x0'], b['x1']), np.clip(p['z'] + r.uniform(-4, 4), b['z0'], b['z1'])
                if math.hypot(x - p['x'], z - p['z']) < 22:
                    wire((p['x'], r.uniform(6.4, 7), p['z']), (x, b['h'] + r.uniform(-.6, .7), z), r.uniform(.3, .9), .009, 7)
    # Lines across the alleys, some with laundry.
    B = M['buildings']
    for i, a in enumerate(B):
        for b in B[i + 1:]:
            ox0, ox1 = max(a['x0'], b['x0']), min(a['x1'], b['x1'])
            oz0, oz1 = max(a['z0'], b['z0']), min(a['z1'], b['z1'])
            f = min(a['floors'], b['floors'])
            if f < 2:
                continue
            for ax, lo, hi, g0, g1 in (('x', ox0, ox1, min(a['z1'], b['z1']), max(a['z0'], b['z0'])), ('z', oz0, oz1, min(a['x1'], b['x1']), max(a['x0'], b['x0']))):
                if hi - lo > 2 and 1.5 < g1 - g0 < 11:
                    for k in range(r.integers(1, 4 if g1 - g0 < 6 else 3)):
                        t = r.uniform(lo + .4, hi - .4)
                        y = r.uniform(FH + .8, f * FH + .5)
                        e = t + r.uniform(-1, 1)
                        p, q = ((t, y, g0), (np.clip(e, lo, hi), y + r.uniform(-.4, .4), g1)) if ax == 'x' else ((g0, y, t), (g1, y + r.uniform(-.4, .4), np.clip(e, lo, hi)))
                        wire(p, q, r.uniform(.08, .35), .008, 6)
                        if g1 - g0 < 4.5 and r.random() < .4:
                            m = (np.array(p) + np.array(q)) / 2
                            c.put(f'laundry_{r.integers(0, 3)}', m[0], m[1] - .12, m[2], 90 if ax == 'x' else 0)


def clutter(c):
    """Small loose things. They have no collision, so they stay low or close to walls."""
    r = np.random.default_rng(77)
    solid = [(b['x0'], b['z0'], b['x1'], b['z1']) for b in M['buildings']] + [(w['x0'], w['z0'], w['x1'], w['z1']) for w in M['yardWalls']]

    S0, S1, S2, S3 = np.array(solid).T
    near_ = np.ones(len(solid), bool)

    def free(x, z, pad=.05):
        return abs(x) < HALF - 1 and abs(z) < HALF - 1 and not (near_ & (S0 - pad < x) & (x < S2 + pad) & (S1 - pad < z) & (z < S3 + pad)).any()
    # Sand and dust piled against the foot of every wall.
    for (x0, z0, x1, z1) in solid:
        for ax, p0, p1, w, n in (('x', x0, x1, z1, 1), ('x', x0, x1, z0, -1), ('z', z0, z1, x1, 1), ('z', z0, z1, x0, -1)):
            ln = p1 - p0
            if ln < 1.2:
                continue
            k = max(2, int(ln / .9))
            t = np.linspace(p0 - .1, p1 + .1, k + 1)
            q = np.stack([t if ax == 'x' else np.full(k + 1, w), np.full(k + 1, 3.0), np.full(k + 1, w) if ax == 'x' else t], 1)
            v = nz(q, .55)
            # More sand towards the open side of the village.
            out = np.clip((max(abs(x0 + x1), abs(z0 + z1)) / 2 - 40) / 70, 0, 1)
            hh = np.clip((v - .3 + .1 * out) * (.5 + .2 * out), 0, .3)
            dd = .12 + hh * 3.4
            for b in M['buildings']:
                if (b['x0'], b['z0'], b['x1'], b['z1']) != (x0, z0, x1, z1):
                    continue
                for o in b['openings']:
                    if o['door'] and ((ax == 'x' and abs(((o['z0'] + o['z1']) / 2) - w) < .5) or (ax == 'z' and abs(((o['x0'] + o['x1']) / 2) - w) < .5)):
                        m = (o['x0'] + o['x1']) / 2 if ax == 'x' else (o['z0'] + o['z1']) / 2
                        hh = np.where(np.abs(t - m) < 1.5, 0, hh)
            P, N, B = [], [], []
            for i in range(k + 1):
                for f, y in ((0, hh[i]), (.35, hh[i] * .42), (1, -.004)):
                    a, o = t[i], w + n * dd[i] * f
                    P.append((a, y + (.004 if f == 0 else 0), o) if ax == 'x' else (o, y, a))
                    m = np.array([0, 1.0, n * .55 * (1 - f)] if ax == 'x' else [n * .55 * (1 - f), 1.0, 0])
                    N.append(m / np.linalg.norm(m))
                    B.append(np.clip(v[i] * 1.3 - .2, 0, 1))
            I = []
            for i in range(k):
                if hh[i] < .012 and hh[i + 1] < .012:
                    continue
                for j in range(2):
                    a = i * 3 + j
                    tr = [[a, a + 1, a + 4], [a, a + 4, a + 3]]
                    pa, pb, pc = (np.array(P[z]) for z in tr[0])
                    if np.cross(pb - pa, pc - pa)[1] < 0:
                        tr = [[x, z, y] for x, y, z in tr]
                    I += tr
            if I:
                P = np.array(P)
                c.g.add(P, N, P[:, [0, 2]], I, 'packed', (1, 1, 1), 'sand', B)
    # Stones: many near walls and rubble, few on the open street.
    names = [f'stone_{i}' for i in range(6)] + ['blockstone']
    for (x0, z0, x1, z1) in solid:
        per = 2 * (x1 - x0 + z1 - z0)
        for _ in range(int(per * .4)):
            s = r.random() * per
            if s < x1 - x0: x, z, nx, n_z = x0 + s, z1, 0, 1
            elif s < 2 * (x1 - x0): x, z, nx, n_z = x0 + s - (x1 - x0), z0, 0, -1
            elif s < 2 * (x1 - x0) + z1 - z0: x, z, nx, n_z = x1, z0 + s - 2 * (x1 - x0), 1, 0
            else: x, z, nx, n_z = x0, z0 + s - 2 * (x1 - x0) - (z1 - z0), -1, 0
            d = r.exponential(.45) + .08
            x, z = x + nx * d, z + n_z * d
            if free(x, z) and not prop_at(x, z):
                k = r.random()
                c.put(names[6] if k < .16 else names[r.integers(0, 6)], x, .02, z, r.uniform(0, 360), r.uniform(.3, 1.15) if k >= .16 else 1, shade((1, 1, 1), r.uniform(.75, 1.15)), r.uniform(-25, 25) if k >= .16 else 0)
    for _ in range(2400):
        x, z = r.uniform(-HALF, HALF, 2)
        if free(x, z) and not prop_at(x, z):
            c.put(names[r.integers(0, 6)], x, .01, z, r.uniform(0, 360), r.uniform(.15, .6), shade((1, 1, 1), r.uniform(.7, 1.1)))
    # Household things in the corners between walls and ground.
    things = ['trashbag', 'trashbag', 'box', 'box', 'plastic_crate', 'tub', 'jerrycan', 'chair', 'bin', 'bin_rust', 'gas', 'cement', 'cement', 'tire', 'barrel_c', 'heap_1', 'branches', 'rebars', 'crate_d', 'ammobox']
    for b in M['buildings']:
        for side in 'snew':
            o, u, n, yaw, W = side_frame(b, side)
            for _ in range(int(W / 3.2) + 1):
                if r.random() < .45:
                    continue
                s = r.uniform(.3, W - .3)
                nm = things[r.integers(0, len(things))]
                p = o + u * s + n * {'heap_1': .6, 'branches': .5, 'rebars': .5}.get(nm, .36)
                door = any(q['door'] and abs((q['x0'] + q['x1']) / 2 - p[0]) < 1.6 and abs((q['z0'] + q['z1']) / 2 - p[2]) < 1.6 for q in b['openings'])
                st = b['stairs']
                if door or (st and st['x0'] - .6 < p[0] < st['x1'] + .6 and st['z0'] - .6 < p[2] < st['z1'] + .6) or prop_at(p[0], p[2], .35) or not free(p[0], p[2], .1):
                    continue
                c.put(nm, *p, r.uniform(0, 360), 1, (1, 1, 1), 90 if nm == 'tire' else 0) if nm != 'tire' else c.put(nm, p[0], .085, p[2], r.uniform(0, 360), pitch=90)
                if nm == 'trashbag' and r.random() < .7:
                    q = p + u * r.uniform(.4, .6)
                    if free(q[0], q[2], .1):
                        c.put('trashbag', *q, r.uniform(0, 360), r.uniform(.75, 1))
    # Dry shrubs and weeds.
    for _ in range(900):
        x, z = r.uniform(-HALF + 1, HALF - 1, 2)
        # Most of them grow on empty lots and at the edge.
        if max(abs(x), abs(z)) < 70 and r.random() < .5:
            continue
        st = any(s['x0'] - .2 < x < s['x1'] + .2 and s['z0'] - .2 < z < s['z1'] + .2 for s in M['streets'])
        if free(x, z, .2) and not st and not prop_at(x, z, .2):
            c.put(f'shrub_{r.integers(0, 4)}', x, 0, z, r.uniform(0, 360), r.uniform(.5, 1.1))
    for x, z in ((1.6, 21), (-2.4, 47), (12.2, -24), (14.1, -52), (-31, 9.4), (33, -1.2), (57, 1.6), (-52, 6.9)):
        c.put('manhole', x, -.03, z, r.uniform(0, 360))


def save(c):
    P, N, U, A, B2, B, T, LM, I = c.g.merged()
    reg = np.full(len(P), -1, np.int32)
    k = 0
    for i, p in enumerate(c.g.parts):
        if i in c.reg_of:
            reg[k:k + len(p[0])] = c.reg_of[i]
        k += len(p[0])
    # Parts that only the open country uses, see src/client/render/scatter.ts.
    names = sorted({i[0] for i in c.inst} | {'target', 'panel_mark', 'marker', 'jeep', 'wreck_a', 'wreck_van'})
    ix = {n: i for i, n in enumerate(names)}
    inst = np.array([(ix[i[0]], *i[1:]) for i in c.inst], np.float32)
    np.savez(f'{OUT}/city.npz', pos=P, nor=N, uv=U, lay=A, lay2=B2, blend=B, tint=T, lm=LM, reg=reg, idx=I, names=np.array(names), inst=inst, regions=np.array(c.regions, np.float32), ground=c.ground_region, dyn=np.array(c.dyn, np.int32).reshape(-1, 2),
             stains=np.array([(a, {'soot': 0, 'leak': 1, 'drip': 2}[b], *q) for a, b, *q in c.stains if a is not None], np.float32))
    cnt = {n: int((inst[:, 0] == ix[n]).sum()) for n in names}
    near = sum(cnt[n] * len(PARTS[n].near.merged()[8]) for n in names if n in PARTS)
    print('explicit', len(P), 'verts', len(I), 'tris; regions', len(c.regions), 'area', round(sum(w * h for w, h, _ in c.regions)), 'instances', len(inst), 'kit tris', near)
    print('missing parts:', {n: cnt[n] for n in names if n not in PARTS})
    print({n: cnt[n] for n in names if n in PARTS and cnt[n] * len(PARTS[n].near.merged()[8]) > 15000})


if __name__ == '__main__':
    main()
