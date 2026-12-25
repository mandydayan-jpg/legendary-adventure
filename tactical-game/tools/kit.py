"""Library of building and street parts made from the tiling layers. Facade parts: x right, y up from the bottom of the
opening, z out of the wall, origin on the outer wall plane. Each part has a near and a far mesh."""
import math
import numpy as np
from geo import G, L, chunk, hexc, rotm, Noise

PARTS = {}


class Part:
    def __init__(self, near, far=None, kind='L', fine=False):
        self.near, self.far, self.kind, self.fine = near, far, kind, fine


def part(name, far=None, fine=False):
    def deco(f):
        r = f()
        near, fr = r if isinstance(r, tuple) else (r, far)
        PARTS[name] = Part(near, fr, 'L', fine)
        return f
    return deco


W = (1, 1, 1)
DARK = (.12, .12, .12)
ALU = hexc(0xb9b6ae)
IRON = hexc(0x6a6259)
WW, WH, D = 1.25, 1.15, .2


def frame(g, w, h, z, t=.05, dp=.05, tint=ALU, layer='paint_metal', mull=0, trans=0, back=''):
    """Window frame made of flat bars, seen from outside; with back='n' from the room as well."""
    x0, x1 = -w / 2, w / 2
    s = 'n'.replace(back or '-', '')
    g.box(x0, 0, z - dp, x0 + t, h, z, layer, tint, s + 'wud')
    g.box(x1 - t, 0, z - dp, x1, h, z, layer, tint, s + 'eud')
    g.box(x0 + t, 0, z - dp, x1 - t, t, z, layer, tint, s + 'wed')
    g.box(x0 + t, h - t, z - dp, x1 - t, h, z, layer, tint, s + 'weu')
    for i in range(mull):
        c = x0 + w * (i + 1) / (mull + 1)
        g.box(c - t / 2, t, z - dp, c + t / 2, h - t, z + .008, layer, tint, 'nud')
    for i in range(trans):
        c = h * (.72 + i)
        g.box(x0 + t, c - t / 2, z - dp, x1 - t, c + t / 2, z + .004, layer, tint, 'nwe')


def sill(g, w, layer='concrete', tint=W):
    g.box(-w / 2 - .07, -.07, -D, w / 2 + .07, 0, .07, layer, tint, 'n')


def bars(g, w, h, z, step=.115, r=.008, tint=IRON):
    n = max(2, round(w / step))
    for i in range(n + 1):
        x = -w / 2 + w * i / n
        g.box(x - r, 0, z - r, x + r, h, z + r, 'paint_metal', tint, 'nud')
    for y in (.02, h * .5, h - .02):
        g.box(-w / 2 - .04, y - .012, z - .006, w / 2 + .04, y + .012, z + .014, 'paint_metal', tint, 'nwe')


def pane(g, x0, x1, y0, y1, z, layer='glass', tint=W, **k):
    g.quad((x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z), layer, tint, **k)


def hollow(g, depth, tint, w=WW, h=WH):
    """Dark space behind an opening of a sealed house: a back and four sides that face inwards, so that no slanting view passes beside it."""
    x0, x1, y0, y1, a, b = -w / 2 - .04, w / 2 + .04, -.04, h + .04, -D + .01, -depth
    pane(g, x0, x1, y0, y1, b, 'cloth', tint)
    g.quad((x0, y0, a), (x0, y0, b), (x0, y1, b), (x0, y1, a), 'cloth', tint)
    g.quad((x1, y0, b), (x1, y0, a), (x1, y1, a), (x1, y1, b), 'cloth', tint)
    g.quad((x0, y1, a), (x0, y1, b), (x1, y1, b), (x1, y1, a), 'cloth', tint)
    g.quad((x0, y0, b), (x0, y0, a), (x1, y0, a), (x1, y0, b), 'cloth', tint)


def farwin(layer='glass', tint=W, z=-.12, w=WW, h=WH, s=True):
    g = G()
    pane(g, -w / 2, w / 2, 0, h, z, layer, tint)
    if s:
        g.quad((-w / 2, 0, .06), (w / 2, 0, .06), (w / 2, 0, -.2), (-w / 2, 0, -.2), 'concrete')
    return g


@part('win_slide')
def _():
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.1, mull=0)
    pane(g, -WW / 2 + .05, .03, .05, WH - .05, -.125)
    pane(g, -.03, WW / 2 - .05, .05, WH - .05, -.14)
    g.box(-.03, .05, -.145, .03, WH - .05, -.112, 'paint_metal', ALU, 'nud')
    return g, farwin()


@part('win_open')
def _():
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.1)
    pane(g, 0, WW / 2 - .05, .05, WH - .05, -.125)
    g.box(-.03, .05, -.145, .02, WH - .05, -.112, 'paint_metal', ALU, 'nud')
    hollow(g, .55, (.02, .02, .022))
    pane(g, -WW / 2 + .02, -.18, .02, WH - .04, -.3, 'cloth', hexc(0x8d7a5e))
    return g, farwin(tint=(.6, .6, .6))


@part('win_grille')
def _():
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.12, mull=1)
    pane(g, -WW / 2 + .05, WW / 2 - .05, .05, WH - .05, -.15)
    bars(g, WW + .04, WH, .02)
    return g, farwin(tint=(.8, .8, .8))


@part('win_bulge')
def _():
    """Iron grille that bulges out at the bottom, a very common local pattern."""
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.12, mull=1)
    pane(g, -WW / 2 + .05, WW / 2 - .05, .05, WH - .05, -.15)
    n = 9
    for i in range(n + 1):
        x = -WW / 2 + WW * i / n
        g.tube([(x, WH, .02), (x, WH * .55, .03), (x, WH * .3, .2), (x, .06, .2), (x, 0, .03)], .008, 4, 'paint_metal', hexc(0x4d4a45))
    for y, z in ((WH - .02, .025), (WH * .55, .035), (.08, .205)):
        g.box(-WW / 2 - .02, y - .012, z - .006, WW / 2 + .02, y + .012, z + .012, 'paint_metal', hexc(0x4d4a45), 'nwe')
    return g, farwin(tint=(.8, .8, .8))


@part('win_shutter')
def _():
    g = G()
    sill(g, WW)
    pane(g, -WW / 2 + .04, WW / 2 - .04, 0, WH - .16, -.07, 'shutter')
    g.box(-WW / 2, WH - .18, -.2, WW / 2, WH, -.03, 'paint_metal', hexc(0xc9c1ae), 'nu')
    g.box(-WW / 2, 0, -.1, -WW / 2 + .05, WH - .18, -.05, 'paint_metal', hexc(0xc9c1ae), 'nwud')
    g.box(WW / 2 - .05, 0, -.1, WW / 2, WH - .18, -.05, 'paint_metal', hexc(0xc9c1ae), 'neud')
    return g, farwin('shutter', z=-.07)


@part('win_half')
def _():
    g = G()
    sill(g, WW)
    pane(g, -WW / 2 + .04, WW / 2 - .04, WH * .42, WH - .16, -.07, 'shutter')
    g.box(-WW / 2 + .04, WH * .42 - .05, -.085, WW / 2 - .04, WH * .42, -.055, 'paint_metal', hexc(0xc9c1ae), 'nu')
    g.box(-WW / 2, WH - .18, -.2, WW / 2, WH, -.03, 'paint_metal', hexc(0xc9c1ae), 'nu')
    frame(g, WW, WH, -.12, mull=1)
    pane(g, -WW / 2 + .05, WW / 2 - .05, .05, WH * .6, -.15)
    f = farwin()
    pane(f, -WW / 2, WW / 2, WH * .42, WH, -.07, 'shutter')
    return g, f


@part('win_broken')
def _():
    rng = np.random.default_rng(3)
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.1, tint=tuple(np.array(ALU) * .5))
    hollow(g, .9, (.012, .012, .014))
    for _ in range(9):
        side = rng.integers(0, 4)
        t = rng.uniform(-.42, .42)
        s = rng.uniform(.06, .22)
        if side == 0:
            p = [(t * WW - s / 2, .05), (t * WW + s / 2, .05), (t * WW + rng.uniform(-.1, .1), .05 + s)]
        elif side == 1:
            p = [(t * WW + s / 2, WH - .05), (t * WW - s / 2, WH - .05), (t * WW + rng.uniform(-.1, .1), WH - .05 - s)]
        elif side == 2:
            y = WH / 2 + t * WH * .9
            p = [(-WW / 2 + .05, y + s / 2), (-WW / 2 + .05, y - s / 2), (-WW / 2 + .05 + s, y)]
        else:
            y = WH / 2 + t * WH * .9
            p = [(WW / 2 - .05, y - s / 2), (WW / 2 - .05, y + s / 2), (WW / 2 - .05 - s, y)]
        P = np.array([(x, y, -.125) for x, y in p])
        g.add(P, (0, 0, 1), P[:, :2], [[0, 1, 2]], 'glass')
    return g, farwin('cloth', (.015, .015, .017), z=-.2)


@part('win_brick')
def _():
    g = G()
    sill(g, WW)
    pane(g, -WW / 2, WW / 2, 0, WH, -.1, 'block')
    return g, farwin('block', z=-.1)


@part('win_board')
def _():
    g = G()
    sill(g, WW)
    hollow(g, .6, (.015, .015, .017))
    rng = np.random.default_rng(8)
    y = .04
    while y < WH - .1:
        h = rng.uniform(.15, .22)
        g.obox((rng.uniform(-.03, .03), y + h / 2, .02), (WW + rng.uniform(.1, .25), h, .025), rotm(rz=rng.uniform(-.06, .06)), 'planks')
        y += h + rng.uniform(.01, .07)
    # The planks lie on the wall. From the side the view goes behind them, so the opening itself is closed as well.
    far = farwin('planks', z=.02, s=False)
    pane(far, -WW / 2, WW / 2, 0, WH, -.06, 'cloth', (.015, .015, .017))
    return g, far


@part('win_curtain')
def _():
    g = G()
    sill(g, WW)
    frame(g, WW, WH, -.1, mull=1, trans=1)
    pane(g, -WW / 2 + .05, WW / 2 - .05, .05, WH - .05, -.16, 'cloth', hexc(0xa08c74))
    return g, farwin('cloth', hexc(0xa08c74))


def door(w, h, tint, ribs=3, handle=True, z=-.08):
    g = G()
    t = .06
    g.box(-w / 2, 0, -.2, -w / 2 + t, h, .015, 'paint_metal', tuple(np.array(tint) * .7), 'nd')
    g.box(w / 2 - t, 0, -.2, w / 2, h, .015, 'paint_metal', tuple(np.array(tint) * .7), 'nd')
    g.box(-w / 2 + t, h - t, -.2, w / 2 - t, h, .015, 'paint_metal', tuple(np.array(tint) * .7), 'nwe')
    pane(g, -w / 2 + t, w / 2 - t, 0, h - t, z, 'paint_metal', tint)
    leaf = 2 if w > 1.3 else 1
    for k in range(leaf):
        a = -w / 2 + t + (w - 2 * t) * k / leaf + .06
        b = -w / 2 + t + (w - 2 * t) * (k + 1) / leaf - .06
        for i in range(ribs):
            y0 = .1 + (h - .2) * i / ribs
            y1 = .1 + (h - .2) * (i + 1) / ribs - .06
            for q in ((a, y0, b, y0 + .025), (a, y1 - .025, b, y1), (a, y0 + .025, a + .025, y1 - .025), (b - .025, y0 + .025, b, y1 - .025)):
                g.box(q[0], q[1], z, q[2], q[3], z + .018, 'paint_metal', tint, 'n')
        if leaf == 2 and k:
            g.box(-.012, 0, z, .012, h - t, z + .02, 'paint_metal', tuple(np.array(tint) * .6), 'nud')
    if handle:
        g.box(w / 2 - .2, 1, z, w / 2 - .12, 1.16, z + .045, 'rust', W, 'n')
    f = G()
    pane(f, -w / 2, w / 2, 0, h, -.06, 'paint_metal', tint)
    return g, f


for _n, _c in (('door_green', 0x4f6b55), ('door_blue', 0x4d6880), ('door_brown', 0x6e5440), ('door_white', 0xb8b2a3)):
    PARTS[_n] = Part(*door(1.05, 2.15, hexc(_c)))
    PARTS['big_' + _n] = Part(*door(1.7, 2.25, hexc(_c), 2))


@part('door_frame')
def _():
    """Open doorway of an enterable room: worn wooden jamb."""
    g = G()
    w, h, t = 1.7, 2.25, .05
    g.box(-w / 2, 0, -.3, -w / 2 + t, h, .012, 'planks', W, 'd')
    g.box(w / 2 - t, 0, -.3, w / 2, h, .012, 'planks', W, 'd')
    g.box(-w / 2 + t, h - t, -.3, w / 2 - t, h, .012, 'planks', W, 'we')
    return g


@part('win_frame')
def _():
    """Empty window hole of an enterable room: bent frame, a few bars."""
    g = G()
    g.box(-WW / 2 - .05, -.05, -.32, WW / 2 + .05, 0, .06, 'concrete')
    frame(g, WW, 1.15, -.1, .04, .04, tuple(np.array(ALU) * .6), back='n')
    return g


@part('win_bars')
def _():
    g = G()
    g.box(-WW / 2 - .05, -.05, -.32, WW / 2 + .05, 0, .06, 'concrete')
    n = 8
    for i in range(1, n):
        x = -WW / 2 + WW * i / n
        g.box(x - .008, 0, -.15, x + .008, 1.15, -.134, 'rust', W, 'ud')
    for y in (.3, .85):
        g.box(-WW / 2, y - .012, -.148, WW / 2, y + .012, -.13, 'rust', W, 'we')
    return g


@part('door_balcony')
def _():
    g = G()
    w, h = 1.7, 2.2
    frame(g, w, h, -.1, .06, mull=1, trans=0)
    pane(g, -w / 2 + .06, w / 2 - .06, .06, h - .06, -.14)
    g.box(-w / 2 + .06, .5, -.13, w / 2 - .06, .56, -.095, 'paint_metal', ALU, 'nwe')
    return g, farwin(w=w, h=h, s=False)


@part('door_balcony_shut')
def _():
    g = G()
    w, h = 1.7, 2.2
    pane(g, -w / 2 + .04, w / 2 - .04, 0, h - .2, -.07, 'shutter')
    g.box(-w / 2, h - .22, -.2, w / 2, h, -.03, 'paint_metal', hexc(0xc9c1ae), 'nu')
    return g, farwin('shutter', w=w, h=h, z=-.07, s=False)


@part('ac_box', fine=True)
def _():
    g = G()
    c = hexc(0xc3bcab)
    g.box(-.4, 0, .06, .4, .56, .36, 'paint_metal', c, '')
    for i in range(9):
        g.box(-.33, .06 + i * .05, .355, .12, .075 + i * .05, .372, 'paint_metal', tuple(np.array(c) * .55), 'n')
    g.cyl((.24, .28, .355), (.24, .28, .374), .11, n=12, layer='paint_metal', tint=tuple(np.array(c) * .3))
    for x in (-.32, .32):
        g.box(x - .02, -.05, 0, x + .02, 0, .38, 'rust')
        g.box(x - .015, -.32, 0, x + .015, 0, .03, 'rust')
    g.tube([(.42, .1, .1), (.5, .05, .06), (.5, -.9, .04)], .014, 5, 'plastic', hexc(0x8f8a7d))
    f = G()
    f.box(-.4, 0, .02, .4, .56, .36, 'paint_metal', c, 'n')
    return g, f


@part('pipe', fine=True)
def _():
    """Drain pipe, 3.1 m, scaled in height."""
    g = G()
    g.cyl((0, 0, .075), (0, 3.1, .075), .05, n=8, layer='plastic', tint=hexc(0xa39b8b), cap=False)
    for y in (.4, 1.9):
        g.box(-.065, y, 0, .065, y + .05, .135, 'rust', W, 'n')
    return g


@part('meter', fine=True)
def _():
    g = G()
    g.box(-.2, 0, 0, .2, .5, .16, 'paint_metal', hexc(0x99958a), 'n')
    g.box(-.17, .04, .16, .17, .46, .17, 'paint_metal', hexc(0x7d7a72), 'n')
    for x in (-.1, .02, .12):
        g.cyl((x, .5, .05), (x, 2.2, .04), .013, n=5, layer='plastic', tint=DARK, cap=False)
    return g


@part('lamp', fine=True)
def _():
    g = G()
    g.box(-.05, 0, 0, .05, .16, .05, 'paint_metal', IRON, 'n')
    g.tube([(0, .1, .04), (0, .22, .2), (0, .22, .42)], .016, 6, 'paint_metal', IRON)
    g.lathe([(.11, -.05), (.09, .02), (.03, .06), (.0, .07)], 10, 'paint_metal', IRON, (0, .19, .44))
    # The inside of the shade and the bulb are what one sees from the street.
    g.lathe([(.0, .064), (.028, .054), (.086, .016), (.106, -.05)], 10, 'paint_metal', tuple(np.array(IRON) * 1.5), (0, .19, .44))
    g.lathe([(.0, -.046), (.024, -.036), (.03, -.012), (.018, .022), (.0, .05)], 8, 'plaster', (1.5, 1.42, 1.25), (0, .19, .44))
    return g


@part('dish', fine=True)
def _():
    g = G()
    g.cyl((0, 0, 0), (0, .55, 0), .022, n=6, layer='rust')
    d = G()
    d.lathe([(.0, .0), (.16, .02), (.3, .07), (.42, .15)], 14, 'paint_metal', hexc(0xb5afa2))
    d.lathe([(.42, .15), (.3, .075), (.16, .025), (.0, .005)], 14, 'paint_metal', hexc(0xa39d90))
    d.tube([(0, .02, .3), (0, .4, .02)], .01, 4, 'rust')
    d.cyl((0, .36, .02), (0, .46, .02), .03, n=6, layer='plastic', tint=DARK)
    g.merge(d, rotm(rx=1.0), (0, .55, .04))
    return g


@part('tank')
def _():
    """Black or white roof water tank on a steel stand."""
    g = G()
    c = (1, 1, 1)
    r = .5
    prof = [(0, .16), (r * .96, .16), (r, .2)]
    y = .2
    for i in range(5):
        prof += [(r, y + .03), (r, y + .15), (r - .022, y + .165), (r - .022, y + .185)]
        y += .185
    prof += [(r, y + .02), (r * .9, y + .12), (r * .5, y + .2), (.17, y + .22), (.17, y + .22), (.19, y + .22), (.19, y + .28), (.19, y + .28), (0, y + .29)]
    g.lathe(prof, 20, 'plastic', c)
    for a in range(4):
        x, z = math.cos(a * math.pi / 2 + .785) * .45, math.sin(a * math.pi / 2 + .785) * .45
        g.box(x - .025, 0, z - .025, x + .025, .16, z + .025, 'rust', W, 'd')
    g.box(-.5, .1, -.5, .5, .16, .5, 'rust', W)
    g.tube([(.45, .3, 0), (.62, .3, 0), (.62, .03, 0), (.9, .03, .2)], .02, 6, 'plastic', hexc(0x8f8a7d))
    f = G().lathe([(r, .1), (r, 1.2), (.2, 1.42), (0, 1.42)], 8, 'plastic', c)
    return g, f


@part('solar')
def _():
    g = G()
    R = rotm(rx=.75)
    g.obox((0, .62, 0), (1.0, .06, 1.7), R, 'glass')
    for x in (-.52, .52):
        g.obox((x, .62, 0), (.04, .09, 1.72), R, 'paint_metal', ALU)
        g.box(x - .02, 0, -.62, x + .02, 1.2, -.58, 'rust', W, 'd')
        g.box(x - .02, 0, .55, x + .02, .1, .59, 'rust', W, 'd')
    h = G().lathe([(0, 0), (.24, 0), (.26, .03), (.26, 1.17), (.24, 1.2), (0, 1.2)], 14, 'paint_metal', hexc(0xc4beb0))
    g.merge(h, rotm(rz=math.pi / 2), (.6, 1.45, -.62))
    f = G().obox((0, .62, 0), (1.0, .06, 1.7), R, 'glass')
    f.box(-.6, 1.2, -.85, .6, 1.7, -.4, 'paint_metal', hexc(0xc4beb0))
    return g, f


@part('antenna', fine=True)
def _():
    g = G()
    g.cyl((0, 0, 0), (0, 2.6, 0), .018, n=5, layer='rust')
    for i in range(6):
        s = .5 - i * .05
        g.box(-s, 2.1 + i * .08 - .004, -.006, s, 2.1 + i * .08 + .004, .006, 'paint_metal', ALU)
    return g


def rebar(g, x, z, y, rng, h=(.35, .8), n=4, r=.09):
    for i in range(n):
        a = i * math.pi / 2 + .78
        bx, bz = x + math.cos(a) * r, z + math.sin(a) * r
        t = rng.uniform(*h)
        g.tube([(bx, y - .05, bz), (bx + rng.uniform(-.02, .02), y + t * .6, bz + rng.uniform(-.02, .02)), (bx + rng.uniform(-.12, .12), y + t, bz + rng.uniform(-.12, .12))], .009, 4, 'rust')


@part('column')
def _():
    """Unfinished roof column with starter bars."""
    g = G()
    g.box(-.15, 0, -.15, .15, .55, .15, 'concrete', W, 'd')
    rebar(g, 0, 0, .55, np.random.default_rng(1))
    f = G().box(-.15, 0, -.15, .15, .7, .15, 'concrete', W, 'd')
    return g, f


def pillow(g, c, s, R, rng, layer='hessian', tint=W, nu=10, nv=5):
    """Filled bag: superellipsoid with flattened sides and small dents."""
    P, N, U, I = [], [], [], []
    ph = rng.uniform(0, 6.28, 6)
    for v in range(nv + 1):
        b = -math.pi / 2 + math.pi * v / nv
        for u in range(nu + 1):
            a = 2 * math.pi * u / nu
            f = lambda t: math.copysign(abs(t) ** .55, t)
            d = np.array([f(math.cos(b)) * f(math.cos(a)), f(math.sin(b)) * .98, f(math.cos(b)) * f(math.sin(a))])
            k = 1 + .05 * math.sin(3 * a + ph[0]) * math.cos(2 * b + ph[1]) + .035 * math.sin(5 * a + ph[2] + 3 * b)
            P.append(d * k * np.asarray(s) / 2)
            U.append((a / 6.283 * (s[0] + s[2]), (b / math.pi + .5) * (s[1] + s[2])))
            n = np.array([math.cos(b) * math.cos(a) / s[0], math.sin(b) / s[1] * 1.3, math.cos(b) * math.sin(a) / s[2]])
            N.append(n / np.linalg.norm(n))
    for v in range(nv):
        for u in range(nu):
            a, b = v * (nu + 1) + u, (v + 1) * (nu + 1) + u
            if v > 0:
                I.append([a, b, a + 1])
            if v < nv - 1:
                I.append([a + 1, b, b + 1])
    P, N = np.array(P) @ R.T + np.asarray(c), np.array(N) @ R.T
    return g.add(P, N, np.array(U) + rng.uniform(0, 3, 2), I, layer, tint)


def bags(length, rows, depth, seed):
    rng = np.random.default_rng(seed)
    g = G()
    bl, bh = .56, .2
    for r in range(rows):
        dn = 2 if r < rows - 1 and depth > .5 else 1
        n = int(length / bl)
        for k in range(dn):
            z = (k - (dn - 1) / 2) * depth / 2
            off = .5 * (r % 2)
            for i in range(n):
                x = -length / 2 + (i + .5 + off * .5 + (.12 if r % 2 else 0)) * length / (n + .4)
                t = tuple(np.array([1, .97, .9]) * rng.uniform(.72, 1.08))
                pillow(g, (x, bh * .46 + r * bh * .87, z + rng.uniform(-.02, .02)), (bl * 1.06, bh * 1.12, .37), rotm(rng.uniform(-.05, .05), rng.uniform(-.12, .12), rng.uniform(-.05, .05)), rng, tint=t, nu=8, nv=4)
    f = G()
    for r in range(rows):
        f.box(-length / 2, r * bh * .87, -depth / 2 + .04 * (r % 2), length / 2, (r + 1) * bh * .87, depth / 2 - .04 * (r % 2), 'hessian', (.9, .87, .8), 'd')
    return g, f


PARTS['sandbags_0'] = Part(*bags(3, 6, .75, 11))
PARTS['sandbags_1'] = Part(*bags(3, 6, .75, 12))


def pile(w, d, h, seed, pieces=46, layer='rubble'):
    """Heap of broken concrete, blocks and reinforcement."""
    rng = np.random.default_rng(seed)
    nz = Noise(seed)
    g = G()
    n = 13
    xs = np.linspace(-w / 2 - .35, w / 2 + .35, n)
    zs = np.linspace(-d / 2 - .35, d / 2 + .35, n)
    X, Z = np.meshgrid(xs, zs)
    q = np.clip(1 - np.sqrt((X / (w / 2 + .3)) ** 2 + (Z / (d / 2 + .3)) ** 2), 0, 1)
    v = nz(np.stack([X.ravel(), X.ravel() * 0, Z.ravel()], 1), 1.6).reshape(X.shape)
    H = h * 1.05 * q ** .75 * (.45 + .9 * v)
    H[q <= 0] = -.03
    g.grid(H, xs[0], zs[0], xs[1] - xs[0], zs[1] - zs[0], layer, layer2='debris', blend=np.clip(v.ravel() * 1.4 - .2, 0, 1))

    def hy(x, z):
        i, j = np.clip((x - xs[0]) / (xs[1] - xs[0]), 0, n - 1.01), np.clip((z - zs[0]) / (zs[1] - zs[0]), 0, n - 1.01)
        a, b = int(i), int(j)
        fx, fz = i - a, j - b
        return H[b, a] * (1 - fx) * (1 - fz) + H[b, a + 1] * fx * (1 - fz) + H[b + 1, a] * (1 - fx) * fz + H[b + 1, a + 1] * fx * fz
    lay = ['concrete', 'block', 'plaster_crack', 'render', 'concrete']
    for i in range(pieces):
        r = rng.random() ** .6
        a = rng.uniform(0, 6.283)
        x, z = math.cos(a) * r * w * .52, math.sin(a) * r * d * .52
        s = rng.uniform(.12, .34) * (1.25 - r * .5)
        k = rng.random()
        la = lay[rng.integers(0, 5)]
        t = tuple(np.ones(3) * rng.uniform(.75, 1.1))
        y = max(0, hy(x, z))
        if k < .16:
            R = rotm(rng.uniform(-.6, .6), rng.uniform(0, 6.28), rng.uniform(-.6, .6))
            sz = (rng.uniform(.5, 1.1), rng.uniform(.09, .15), rng.uniform(.4, .8))
            chunk(rng, sz, 'concrete', t, 14, 1, g, (x * .8, y + .06, z * .8), R)
            if rng.random() < .75:
                for j in range(3):
                    p = np.array([sz[0] * .45, 0, (j - 1) * sz[2] * .25])
                    e = np.array([sz[0] * .45 + rng.uniform(.15, .4), rng.uniform(-.08, .25), (j - 1) * sz[2] * .25 + rng.uniform(-.1, .1)])
                    m = (p + e) / 2 + rng.uniform(-.05, .05, 3)
                    g.tube([R @ v_ + (x * .8, y + .06, z * .8) for v_ in (p, m, e)], .008, 4, 'rust')
        elif k < .45:
            g.obox((x, y + .06, z), (.39, .19, .19), rotm(*rng.uniform(-.7, .7, 3) + np.array([0, rng.uniform(0, 6), 0])), 'block', t)
        else:
            chunk(rng, (s * 1.3, s, s * 1.1), la, t, 10, 1, g, (x, y + s * .22, z))
    f = G()
    m = 5
    ix = np.linspace(0, n - 1, m).round().astype(int)
    f.grid(H[np.ix_(ix, ix)] * 1.12, xs[0], zs[0], xs[ix[1]] - xs[0], zs[ix[1]] - zs[0], layer, layer2='debris', blend=.4)
    return g, f


for _k in range(3):
    PARTS[f'rubble_{_k}'] = Part(*pile(3.2, 2.6, .85, 40 + _k))
PARTS['heap_0'] = Part(*pile(1.7, 1.0, .3, 51, 16, 'debris'))
PARTS['heap_1'] = Part(*pile(1.2, 1.2, .24, 52, 12, 'rubble'))

for _k in range(6):
    _r = np.random.default_rng(70 + _k)
    PARTS[f'stone_{_k}'] = Part(chunk(_r, (.22, .15, .18), ['concrete', 'block', 'render', 'plaster_crack', 'concrete', 'block'][_k], W, 9), None, 'L', True)
_g = G()
_g.box(-.195, 0, -.095, .195, .19, .095, 'block')
PARTS['blockstone'] = Part(_g, None, 'L', True)


@part('rebars', fine=True)
def _():
    rng = np.random.default_rng(9)
    g = G()
    for i in range(7):
        a = rng.uniform(-.5, .5)
        x = rng.uniform(-.3, .3)
        g.tube([(x - math.cos(a) * .9, .02 + i * .008, -math.sin(a) * .9), (x, .05 + i * .01, rng.uniform(-.1, .1)), (x + math.cos(a) * .9, .02 + rng.uniform(0, .2), math.sin(a) * .9)], .009, 4, 'rust')
    return g


@part('hesco')
def _():
    """Wire mesh basket lined with cloth and filled with earth."""
    g = G()
    s, h, n = .6, 1.36, 6
    wire = hexc(0x8d8a80)
    for k in range(4):
        R = rotm(ry=k * math.pi / 2)
        u = np.linspace(-1, 1, n + 1)
        v = np.linspace(0, 1, n + 1)
        P, U = [], []
        bulge = lambda a, b: s - .06 + .085 * (1 - a * a) * (1 - (2 * b - 1) ** 4 * .8) + .018 * math.sin(a * 9 + b * 11 + k)
        for b in v:
            for a in u:
                P.append((a * (s - .04), b * h, bulge(a, b)))
                U.append((a * s, b * h))
        P = np.array(P).reshape(n + 1, n + 1, 3)
        N = np.cross(np.gradient(P, axis=1), np.gradient(P, axis=0)).reshape(-1, 3)
        N /= np.linalg.norm(N, axis=1, keepdims=True)
        I = [[j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1] for j in range(n) for i in range(n)] + [[j * (n + 1) + i, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i] for j in range(n) for i in range(n)]
        f = G().add(P.reshape(-1, 3), N, U, I, 'cloth', hexc(0xa3906c), layer2='dirt', blend=np.repeat(np.clip(.9 - v * 2.2, .1, 1), n + 1))
        for i in range(1, 9):
            a = -1 + i * 2 / 9
            f.tube([(a * (s - .04), b * h, bulge(a, b) + .006) for b in (0, .2, .5, .8, 1)], .004, 3, 'paint_metal', wire)
            b = i / 9
            f.tube([(q * (s - .04), b * h, bulge(q, b) + .006) for q in (-1, -.5, 0, .5, 1)], .004, 3, 'paint_metal', wire)
        g.merge(f, R)
    rng = np.random.default_rng(4)
    H = .02 + .1 * rng.random((6, 6))
    H[0] = H[-1] = H[:, 0] = H[:, -1] = 0
    g.grid(H + h - .05, -.58, -.58, 1.16 / 5, 1.16 / 5, 'dirt', layer2='gravel', blend=.4)
    f = G()
    f.box(-.6, 0, -.6, .6, h, .6, 'cloth', hexc(0xa3906c), 'd')
    return g, f


@part('twall')
def _():
    """Precast blast wall, 1.5 m wide, 3.4 m high, 0.5 m thick at the foot."""
    g = G()
    p = [(-.25, 0), (.25, 0), (.25, .22), (.12, .6), (.09, 3.33), (.05, 3.4), (-.05, 3.4), (-.09, 3.33), (-.12, .6), (-.25, .22)]
    w = .735
    n = len(p)
    ys = [y for _, y in p]
    for i in range(1, n):
        (z0, y0), (z1, y1) = p[i], p[(i + 1) % n]
        if y0 == y1 == 0:
            continue
        steps = 3 if abs(y1 - y0) > 1 else 1
        for s in range(steps):
            a, b = s / steps, (s + 1) / steps
            za, ya, zb, yb = z0 + (z1 - z0) * a, y0 + (y1 - y0) * a, z0 + (z1 - z0) * b, y0 + (y1 - y0) * b
            # The outline runs up one side and down the other, so the same order of corners faces outwards on both.
            g.quad((-w, ya, za), (w, ya, za), (w, yb, zb), (-w, yb, zb), 'concrete_panel', (.95, .93, .9), layer2='dirt', blend=np.clip([.55 - ya * .5, .55 - ya * .5, .55 - yb * .5, .55 - yb * .5], .05, 1))
    for x, sg in ((w, 1), (-w, -1)):
        P = np.array([(x, y, z) for z, y in p])
        # The outline is not convex: strips between its two sides.
        o = [t for a, b, c, d in ((0, 1, 2, 9), (9, 2, 3, 8), (8, 3, 4, 7), (7, 4, 5, 6)) for t in ([a, b, c], [a, c, d])]
        q = np.cross(P[1] - P[0], P[2] - P[0])[0] * sg
        g.add(P, (sg, 0, 0), P[:, [2, 1]], o if q > 0 else [[a, c, b] for a, b, c in o], 'concrete')
    for x in (-.4, .4):
        g.tube([(x - .06, 3.39, 0), (x - .05, 3.5, 0), (x + .05, 3.5, 0), (x + .06, 3.39, 0)], .012, 5, 'rust')
    f = G()
    f.box(-w, 0, -.12, w, 3.4, .12, 'concrete_panel', (.95, .93, .9), 'd')
    return g, f


def wire_coil(length=1.5, r=.26, turns=5):
    g = G()
    n = turns * 9
    pts = [(-length / 2 + length * i / n, r + r * math.sin(i / 9 * 6.283), r * math.cos(i / 9 * 6.283)) for i in range(n + 1)]
    g.tube(pts, .006, 3, 'paint_metal', hexc(0x8f8c84))
    return g


PARTS['wire'] = Part(wire_coil(), None, 'L', True)


@part('dumpster')
def _():
    g = G()
    c = W
    w, d, h = 1.9, 1.1, 1.22
    b = .88
    q = [(-w / 2 * b, .16, -d / 2 * b), (w / 2 * b, .16, -d / 2 * b), (w / 2 * b, .16, d / 2 * b), (-w / 2 * b, .16, d / 2 * b)]
    t = [(-w / 2, h, -d / 2), (w / 2, h, -d / 2), (w / 2, h, d / 2), (-w / 2, h, d / 2)]
    for i in range(4):
        j = (i + 1) % 4
        g.quad(q[j], q[i], t[i], t[j], 'paint_metal', c, layer2='rust', blend=[.6, .6, .2, .2])
        ti, tj = np.array(t[i]) * [.96, 1, .94], np.array(t[j]) * [.96, 1, .94]
        qi, qj = np.array(q[i]) * [.96, 1.2, .94], np.array(q[j]) * [.96, 1.2, .94]
        g.quad(qi, qj, tj, ti, 'rust')
    g.quad(*[np.array(p) * [.96, 1.3, .94] for p in q[::-1]], 'rust')
    g.box(-w / 2 - .03, h - .07, -d / 2 - .03, w / 2 + .03, h, -d / 2 + .02, 'paint_metal', c)
    g.box(-w / 2 - .03, h - .07, d / 2 - .02, w / 2 + .03, h, d / 2 + .03, 'paint_metal', c)
    g.box(-w / 2 - .03, h - .07, -d / 2, -w / 2 + .02, h, d / 2, 'paint_metal', c)
    g.box(w / 2 - .02, h - .07, -d / 2, w / 2 + .03, h, d / 2, 'paint_metal', c)
    for x in (-.6, -.2, .2, .6):
        for s in (-1, 1):
            z = s * d / 2 * .96
            g.box(x - .03, .2, min(z, z + s * .05), x + .03, h - .07, max(z, z + s * .05), 'paint_metal', c, 'ud')
    for x in (-.75, .75):
        for z in (-.4, .4):
            g.cyl((x - .04, .08, z), (x + .04, .08, z), .08, n=8, layer='plastic', tint=DARK)
    rng = np.random.default_rng(2)
    for i in range(12):
        chunk(rng, (.4, .28, .34), ['cloth', 'plastic', 'plywood', 'debris'][i % 4], tuple(rng.uniform(.15, .8, 3)), 9, 1, g, (rng.uniform(-.7, .7), rng.uniform(.7, 1.05), rng.uniform(-.35, .35)))
    f = G().box(-w / 2, .1, -d / 2, w / 2, h, d / 2, 'paint_metal', c, 'd')
    return g, f


def canopy(w, d, drop, seed, tint, tint2=None, n=9, m=5):
    """Sagging cloth roof, front edge lower than the back, thin and visible from both sides."""
    rng = np.random.default_rng(seed)
    ph = rng.uniform(0, 6, 4)
    P = np.zeros((m, n, 3))
    for j in range(m):
        for i in range(n):
            u, v = i / (n - 1) * 2 - 1, j / (m - 1)
            sag = .09 * (1 - u * u) * math.sin(v * math.pi) + .025 * math.sin(u * 7 + ph[0]) * v + .02 * math.sin(v * 9 + u * 4 + ph[1])
            P[j, i] = (u * w / 2, -drop * v - sag, v * d)
    N = np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1)).reshape(-1, 3)
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    if N[:, 1].mean() < 0:
        N = -N
    g = G()
    U = np.stack([P[..., 0], P[..., 2]], -1).reshape(-1, 2)
    I = []
    for j in range(m - 1):
        for i in range(n - 1):
            a = j * n + i
            I += [[a, a + n, a + 1], [a + 1, a + n, a + n + 1]]
    I = np.array(I)
    T = np.tile(np.asarray(tint), (m * n, 1))
    if tint2 is not None:
        # Stripes need their own vertices.
        for i in range(n - 1):
            idx = [j * n + i + k for j in range(m) for k in (0, 1)]
            q = [[2 * j, 2 * j + 2, 2 * j + 1] for j in range(m - 1)] + [[2 * j + 1, 2 * j + 2, 2 * j + 3] for j in range(m - 1)]
            c = tint if i % 2 else tint2
            g.add(P.reshape(-1, 3)[idx], N[idx], U[idx], q, 'cloth', c)
            g.add(P.reshape(-1, 3)[idx] - [0, .006, 0], -N[idx], U[idx], [[a, c_, b] for a, b, c_ in q], 'cloth', c)
    else:
        g.add(P.reshape(-1, 3), N, U, I, 'cloth', T)
        g.add(P.reshape(-1, 3) - [0, .006, 0], -N, U, I[:, [0, 2, 1]], 'cloth', T)
    return g, P


STRIPES = [(0x8a4b3c, 0xb8aa90), (0x4f6a5c, 0xb8aa90), (0x54697e, 0xb5aa95), (0x9a7b45, None), (0x6f6a5c, None)]
for _k, (_a, _b) in enumerate(STRIPES):
    _g, _P = canopy(2.8, 1.25, .5, 90 + _k, hexc(_a), hexc(_b) if _b else None)
    for _x in (-1.38, 1.38):
        _g.tube([(_x, -.04, 0), (_x, -.54, 1.25)], .016, 5, 'rust')
        _g.tube([(_x, -.62, 0), (_x, -.54, 1.25)], .012, 5, 'rust')
    _g.tube([(-1.38, -.54, 1.25), (1.38, -.54, 1.25)], .016, 5, 'rust')
    _f = G()
    _f.quad((-1.4, -.5, 1.25), (1.4, -.5, 1.25), (1.4, 0, 0), (-1.4, 0, 0), 'cloth', hexc(_a))
    _f.quad((1.4, -.5, 1.25), (-1.4, -.5, 1.25), (-1.4, 0, 0), (1.4, 0, 0), 'cloth', hexc(_a))
    PARTS[f'awning_{_k}'] = Part(_g, _f)


def stall(seed, a, b):
    """Market stall: wooden table with crates and goods under a cloth roof. Collision covers the table."""
    rng = np.random.default_rng(seed)
    g = G()
    w, d = 2.6, 1.4
    g.box(-w / 2, .82, -d / 2, w / 2, .88, d / 2, 'planks')
    for x in (-w / 2 + .06, w / 2 - .06):
        for z in (-d / 2 + .06, d / 2 - .06):
            g.box(x - .04, 0, z - .04, x + .04, .82, z + .04, 'wood', W, 'ud')
    g.box(-w / 2 + .02, .3, -d / 2 + .05, w / 2 - .02, .34, d / 2 - .05, 'planks')
    # Cloth hanging in front of the table.
    n = 14
    for s in (1, -1):
        P, N, U, I = [], [], [], []
        for i in range(n):
            u = i / (n - 1) * 2 - 1
            wv = .03 * math.sin(u * 14 + seed)
            for y in (.87, .5, .1):
                P.append((u * w / 2, y, s * (d / 2 + .01 + wv * (.88 - y) * 1.3)))
                N.append((-.3 * math.cos(u * 14 + seed), 0, s))
                U.append((u * w / 2, y))
        for i in range(n - 1):
            for j in range(2):
                p, q = i * 3 + j, (i + 1) * 3 + j
                t = [[p, p + 1, q + 1], [p, q + 1, q]]
                I += t if s > 0 else [[x, z, y] for x, y, z in t]
        N = np.array(N, float)
        N /= np.linalg.norm(N, axis=1, keepdims=True)
        g.add(P, N, U, I, 'hessian' if s < 0 else 'cloth', W if s < 0 else hexc(a))
        # Its other side, seen between the legs.
        g.add(np.array(P) - [0, 0, s * .004], -N, U, [[x, z, y] for x, y, z in I], 'hessian' if s < 0 else 'cloth', W if s < 0 else hexc(a))
    # Crates with produce.
    cols = [0x9c3b22, 0xb8822e, 0x5e7034, 0x7a5a34, 0xa8a08c, 0x6e3a2c]
    for i in range(5):
        x = -w / 2 + .3 + i * .5
        if rng.random() < .18:
            continue
        c = hexc(cols[rng.integers(0, 6)])
        for q in ((x - .22, -.3, x - .2, .2), (x + .2, -.3, x + .22, .2), (x - .2, -.3, x + .2, -.28), (x - .2, .18, x + .2, .2)):
            g.box(q[0], .88, q[1], q[2], 1.05, q[3], 'plywood', W, 'd')
        for k in range(13):
            r = .055
            gx, gz = x + rng.uniform(-.15, .15), rng.uniform(-.23, .13)
            chunk(rng, (.12, .11, .12), 'cloth', tuple(np.array(c) * rng.uniform(.7, 1.15)), 9, 1, g, (gx, .99 + rng.uniform(0, .07), gz))
    # Posts and roof.
    for x in (-w / 2, w / 2):
        g.cyl((x, 0, -d / 2), (x, 2.55, -d / 2), .025, n=6, layer='rust')
        g.cyl((x, 0, d / 2), (x, 2.2, d / 2), .025, n=6, layer='rust')
    r, _ = canopy(w + .5, d + .7, .4, seed, hexc(a), hexc(b) if b else None, 11, 6)
    g.merge(r, None, (0, 2.6, -d / 2 - .3))
    f = G()
    f.box(-w / 2, .1, -d / 2, w / 2, .95, d / 2, 'planks', W, 'd')
    f.quad((-w / 2, 2.2, d / 2 + .3), (w / 2, 2.2, d / 2 + .3), (w / 2, 2.6, -d / 2 - .3), (-w / 2, 2.6, -d / 2 - .3), 'cloth', hexc(a))
    f.quad((w / 2, 2.2, d / 2 + .3), (-w / 2, 2.2, d / 2 + .3), (-w / 2, 2.6, -d / 2 - .3), (w / 2, 2.6, -d / 2 - .3), 'cloth', hexc(a))
    return g, f


for _k, (_a, _b) in enumerate(STRIPES[:4]):
    PARTS[f'stall_{_k}'] = Part(*stall(20 + _k, _a, _b))


@part('launcher')
def _():
    """Improvised rail launcher for unguided rockets, generic shape."""
    g = G()
    c = hexc(0x55604a)
    g.box(-1, .1, -1.5, -.9, .2, 1.5, 'rust')
    g.box(.9, .1, -1.5, 1, .2, 1.5, 'rust')
    for z in (-1.4, 0, 1.4):
        g.box(-1, .1, z - .05, 1, .2, z + .05, 'rust')
    for x in (-1, 1):
        for z in (-1.45, 1.45):
            g.cyl((x, 0, z), (x, .12, z), .12, n=10, layer='rust')
    R = rotm(rx=.72)
    o = np.array([0, .72, -.1])
    for x in (-.75, -.25, .25, .75):
        for s in (-.07, .07):
            g.obox(o + R @ np.array([x + s, 0, 0]), (.035, .05, 2.9), R, 'paint_metal', c)
        r = G()
        r.lathe([(.055, -1.25), (.055, .55), (.075, .62), (.075, 1.0), (.05, 1.25), (.0, 1.36)], 12, 'paint_metal', hexc(0x6a6f5e))
        for k in range(4):
            r.obox((math.cos(k * 1.5708) * .1, -1.15, math.sin(k * 1.5708) * .1), (.11, .2, .008), rotm(ry=-k * 1.5708), 'paint_metal', c)
        g.merge(r, R @ rotm(rx=-math.pi / 2), o + R @ np.array([x, .1, 0]))
    for x in (-.9, .9):
        g.tube([(x, .2, -.9), (x, 1.35, -.95)], .035, 6, 'rust')
        g.tube([(x, .2, 0), (x, 1.3, -.92)], .028, 6, 'rust')
        g.tube([(x, .2, 1.1), tuple(o + R @ np.array([x, 0, 1.2]))], .035, 6, 'rust')
    g.tube([(-.9, 1.3, -.93), (.9, 1.3, -.93)], .03, 6, 'rust')
    f = G()
    f.obox(o + [0, .08, 0], (1.8, .2, 2.7), R, 'paint_metal', c)
    f.box(-1, .1, -1.5, 1, .25, 1.5, 'rust')
    return g, f


@part('pole')
def _():
    """Wooden power pole with cross arms and insulators, 8 m."""
    g = G()
    g.tube([(0, 0, 0), (.01, 4, 0), (0, 8, .02)], [.15, .125, .1], 10, 'bark', (.8, .75, .7))
    for y, w in ((7.6, 1.0), (7.0, .8)):
        g.box(-w, y, -.16, w, y + .1, -.07, 'wood')
        for x in (-w + .1, -w / 2, w / 2, w - .1):
            g.lathe([(.02, 0), (.05, .02), (.03, .06), (.055, .08), (.035, .12), (0, .15)], 8, 'plastic', hexc(0x7c5b48), (x, y + .1, -.115))
        for s in (-1, 1):
            g.tube([(s * w * .6, y + .02, -.13), (s * .08, y - .5, -.12)], .014, 4, 'rust')
    g.box(-.16, 4.2, .1, .16, 4.75, .3, 'paint_metal', hexc(0x8d8a80), 'n')
    g.tube([(.05, 4.75, .15), (.08, 6, .13), (.05, 7, 0)], .014, 5, 'plastic', DARK)
    for y in (1.2, 1.6, 2.0, 2.4, 2.8, 3.2):
        s = 1 if int(y * 10) % 8 else -1
        g.cyl((s * .1, y, 0), (s * .26, y, 0), .01, n=4, layer='rust')
    f = G()
    f.tube([(0, 0, 0), (0, 8, 0)], [.15, .1], 5, 'bark', (.8, .75, .7))
    f.box(-1, 7.6, -.16, 1, 7.7, -.07, 'wood')
    return g, f


def spray(g, z, s=.42, y=1.15, tint=(1.5, .36, .03)):
    """Orange paint mark for everything that a charge can open: a ring with a cross."""
    n = 18
    for i in range(n):
        a, b = 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n
        r0, r1 = s, s - .055
        g.quad((math.cos(a) * r0, y + math.sin(a) * r0, z), (math.cos(b) * r0, y + math.sin(b) * r0, z), (math.cos(b) * r1, y + math.sin(b) * r1, z), (math.cos(a) * r1, y + math.sin(a) * r1, z), 'plaster', tint)
    k = s * .56
    for sx in (1, -1):
        d = .028
        g.quad((-k * sx - d, y - k, z), (-k * sx + d, y - k, z), (k * sx + d, y + k, z), (k * sx - d, y + k, z), 'plaster', tint)


def breach_door():
    """Locked double steel door of an enterable house, seen from both sides."""
    g = G()
    c = hexc(0x59625a)
    w, h = 1.6, 2.2
    for s in (1, -1):
        d = G()
        for x0, x1 in ((-w / 2, -.004), (.004, w / 2)):
            pane(d, x0, x1, .02, h, .03, 'paint_metal', c)
            for i in range(3):
                y0, y1 = .1 + i * .7, .72 + i * .7
                for q in ((x0 + .06, y0, x1 - .06, y0 + .035), (x0 + .06, y1 - .035, x1 - .06, y1), (x0 + .06, y0, x0 + .095, y1), (x1 - .095, y0, x1 - .06, y1)):
                    d.box(q[0], q[1], .03, q[2], q[3], .052, 'paint_metal', tuple(np.array(c) * .85), 'n')
        d.box(-.26, 1.0, .052, .26, 1.07, .075, 'rust', W, 'n')
        d.box(-.05, .86, .07, .05, 1.02, .11, 'paint_metal', hexc(0xa8a398))
        spray(d, .056 if s > 0 else .056, .4, 1.62)
        g.merge(d, rotm(ry=0 if s > 0 else math.pi), (0, 0, -.15))
    g.box(-w / 2, .02, -.18, w / 2, h, -.12, 'paint_metal', c, 'ns')
    f = G().box(-w / 2, 0, -.18, w / 2, h, -.12, 'paint_metal', c)
    return g, f


PARTS['breach_door'] = Part(*breach_door())


def breach_wall():
    """Thin infill of loose blocks in a hole of a thicker wall. Reaches slightly over the edges of the hole."""
    g = G()
    w, h, t = .875, 2.28, .012
    g.box(-w, 0, -.3 - t, w, h, t, 'block', (.96, .94, .9), 'd', layer2='debris', blend=.38)
    rng = np.random.default_rng(5)
    for s in (1, -1):
        d = G()
        # Cracks and missing mortar.
        for i in range(7):
            x, y = rng.uniform(-.7, .7), rng.uniform(.3, 2.0)
            p = [(x, y)]
            for k in range(4):
                p.append((p[-1][0] + rng.uniform(-.16, .16), p[-1][1] + rng.uniform(.05, .18)))
            for (a, b), (c, e) in zip(p, p[1:]):
                q = rng.uniform(.006, .014)
                if max(abs(a), abs(c)) < w - .03 and max(b, e) < h - .04:
                    d.quad((a - q, b, .003), (a + q, b, .003), (c + q, e, .003), (c - q, e, .003), 'burned', (.8, .8, .8))
        spray(d, .006, .46, 1.25)
        g.merge(d, rotm(ry=0 if s > 0 else math.pi), (0, 0, t if s > 0 else -.3 - t))
    f = G().box(-w, 0, -.3 - t, w, h, t, 'block', (.96, .94, .9), 'd')
    return g, f


PARTS['breach_wall'] = Part(*breach_wall())


def breach_edge(top):
    """Broken masonry around the hole, hidden while the infill stands."""
    rng = np.random.default_rng(17 + top)
    g = G()
    pts = [(sx * rng.uniform(.77, .83), y) for sx in (-1, 1) for y in np.arange(.08, 2.2, .17)]
    if top:
        pts += [(x, rng.uniform(2.14, 2.2)) for x in np.arange(-.72, .75, .19)]
    for x, y in pts:
        s = rng.uniform(.1, .2)
        chunk(rng, (s * 1.1, s * .9, .24), ['block', 'render', 'block', 'concrete'][rng.integers(0, 4)], tuple(np.array([1, 1, 1]) * rng.uniform(.7, 1.05)), 9, 1, g, (x, y, -.15 + rng.uniform(-.02, .02)), rotm(rz=rng.uniform(-.5, .5)))
    for i in range(5):
        sx = -1 if i % 2 else 1
        y = rng.uniform(.4, 2.0)
        g.tube([(sx * .84, y, -.15), (sx * .74, y + rng.uniform(-.03, .03), -.15), (sx * .66, y + rng.uniform(-.07, .07), -.15 + rng.uniform(-.05, .05))], .007, 4, 'rust')
    return g


PARTS['breach_edge'] = Part(breach_edge(1), None, 'L', True)
PARTS['breach_edge_y'] = Part(breach_edge(0), None, 'L', True)


@part('well')
def _():
    """Stone well with a wooden frame and a bucket."""
    g = G()
    r, h = .95, .9
    rng = np.random.default_rng(23)
    g.lathe([(r - .06, 0), (r - .06, h - .1), (r - .1, h - .06)], 22, 'block', (.95, .9, .82))
    g.lathe([(r - .36, h - .06), (r - .36, .05)], 22, 'block', (.55, .52, .48))
    g.lathe([(r - .36, .06), (0, .06)], 22, 'plastic', (.03, .035, .035))
    n = 15
    for i in range(n):
        a = 2 * math.pi * i / n
        chunk(rng, (.42, .13, .37), 'render', tuple(np.array([1.1, 1.02, .9]) * rng.uniform(.8, 1.1)), 12, 1, g, (math.cos(a) * (r - .18), h - .03, math.sin(a) * (r - .18)), rotm(ry=-a + math.pi / 2, rx=rng.uniform(-.04, .04)))
        for k in range(3):
            b = a + rng.uniform(0, .4)
            chunk(rng, (.34, .24, .1), 'block', tuple(np.array([1, .95, .86]) * rng.uniform(.75, 1.1)), 10, 1, g, (math.cos(b) * (r - .06), .14 + k * .26, math.sin(b) * (r - .06)), rotm(ry=-b + math.pi / 2))
    for x in (-.8, .8):
        g.box(x - .05, 0, -.05, x + .05, 2.1, .05, 'wood', W, 'd')
    g.cyl((-.9, 1.98, 0), (.9, 1.98, 0), .055, n=8, layer='wood')
    g.tube([(.08, 1.95, .05), (.1, 1.3, .03), (.1, .98, .02)], .009, 4, 'hessian')
    g.lathe([(.09, 0), (.12, .24), (.105, .24), (.08, .02)], 10, 'rust', W, (.1, .72, .02))
    f = G()
    f.lathe([(r, 0), (r, h), (r - .36, h), (r - .36, .1)], 10, 'block', (.95, .9, .82))
    for x in (-.8, .8):
        f.box(x - .05, 0, -.05, x + .05, 2.1, .05, 'wood', W, 'd')
    f.box(-.9, 1.94, -.05, .9, 2.03, .05, 'wood')
    return g, f


@part('tower')
def _():
    """Steel water tower, 13.5 m, on four braced legs of 2.9 m spacing."""
    g, f = G(), G()
    a, H = 1.29, 9.6
    leg = hexc(0x7a7264)
    for sx in (-1, 1):
        for sz in (-1, 1):
            for q in (g, f):
                q.box(sx * a - .09, 0, sz * a - .09, sx * a + .09, H, sz * a + .09, 'paint_metal', leg, 'd')
            g.box(sx * a - .22, 0, sz * a - .22, sx * a + .22, .16, sz * a + .22, 'concrete', W, 'd')
    for k in range(4):
        R = rotm(ry=k * math.pi / 2)
        for i in range(3):
            y0, y1 = .3 + i * 3.1, 3.2 + i * 3.1
            for p, q in (((-a, y0, a), (a, y1, a)), ((a, y0, a), (-a, y1, a))):
                g.tube([R @ np.array(p), R @ np.array(q)], .022, 5, 'rust')
            d = G().box(-a, y1 - .05, a - .05, a, y1 + .05, a + .05, 'paint_metal', leg, 'we')
            g.merge(d, R)
            f.merge(d, R)
    c = hexc(0xb7ad97)
    for q, n in ((g, 28), (f, 12)):
        q.lathe([(0, H), (1.55, H + .02), (1.58, H + .06)], n, 'corrugated_rust', W)
        q.lathe([(1.5, H + .1), (1.5, H + 2.9)], n, 'paint_metal', c)
        q.lathe([(1.56, H + 2.9), (.9, H + 3.45), (.25, H + 3.7), (0, H + 3.72)], n, 'paint_metal', tuple(np.array(c) * .85))
    for y in (H + .5, H + 1.5, H + 2.5):
        g.lathe([(1.5, y - .03), (1.53, y - .02), (1.53, y + .02), (1.5, y + .03)], 28, 'rust')
    # Walkway with a rail, ladder and the down pipe.
    g.lathe([(1.56, H - .02), (2.05, H - .02), (2.05, H + .03), (1.56, H + .03)], 20, 'corrugated_rust', W)
    for i in range(20):
        b = 2 * math.pi * i / 20
        x, z = math.cos(b) * 2.0, math.sin(b) * 2.0
        g.cyl((x, H, z), (x, H + .95, z), .014, n=4, layer='rust')
    for y in (H + .5, H + .95):
        g.tube([(math.cos(2 * math.pi * i / 20) * 2.0, y, math.sin(2 * math.pi * i / 20) * 2.0) for i in range(21)], .014, 4, 'rust')
    for x in (-.22, .22):
        g.cyl((x, 0, a + .16), (x, H + .95, a + .16), .02, n=5, layer='rust')
    for y in np.arange(.35, H + .6, .33):
        g.cyl((-.22, y, a + .16), (.22, y, a + .16), .012, n=4, layer='rust')
    g.cyl((.3, 0, .2), (.3, H, .2), .07, n=8, layer='rust')
    return g, f


@part('target')
def _():
    """Shooting target: board with a painted silhouette and rings on a wooden stand, 1.75 m."""
    g = G()
    for x in (-.24, .24):
        g.box(x - .03, 0, -.05, x + .03, 1.75, 0, 'wood', W, 'd')
    g.box(-.3, .62, 0, .3, 1.8, .028, 'plywood', (1.5, 1.45, 1.35))
    dark = (.1, .1, .1)
    n, z = 20, .028
    # All paint lies in the plane of the board: every shape is cut out of what it covers.
    def disc(cx, cy, rx, ry, t):
        P = np.array([(cx, cy, z)] + [(cx + math.cos(2 * math.pi * i / n) * rx, cy + math.sin(2 * math.pi * i / n) * ry, z) for i in range(n)])
        g.add(P, (0, 0, 1), P[:, :2], [[0, i + 1, (i + 1) % n + 1] for i in range(n)], 'plaster', t)
    g.quad((-.23, .7, z), (.23, .7, z), (.23, 1.38, z), (-.23, 1.38, z), 'plaster', dark)
    disc(0, 1.56, .12, .15, dark)
    for r, t in ((.17, (1.6, 1.5, 1.3)), (.145, dark), (.1, (1.6, 1.5, 1.3)), (.075, dark), (.035, (1.6, .3, .06))):
        disc(0, 1.12, r, r, t)
    g = g.flat(last=True)
    # Behind the seams of the pieces.
    g.quad((-.29, .63, .004), (.29, .63, .004), (.29, 1.79, .004), (-.29, 1.79, .004), 'plaster', (.4, .38, .34))
    f = G().box(-.3, .62, 0, .3, 1.8, .025, 'plaster', (.5, .47, .42))
    f.box(-.27, 0, -.04, .27, .62, 0, 'wood')
    return g, f


@part('panel_mark', fine=True)
def _():
    """Orange cloth panel, 2 m x 0.6 m, marks landing zones and road entries."""
    g = G()
    H = .015 + .02 * np.random.default_rng(3).random((5, 9))
    return g.grid(H, -1, -.3, .25, .15, 'cloth', (1.7, .42, .03))


@part('marker')
def _():
    """Road marker post, 1.1 m."""
    g = G()
    g.box(-.05, 0, -.05, .05, 1.1, .05, 'concrete', (1.25, 1.2, 1.1), 'd')
    g.box(-.054, .78, -.054, .054, .96, .054, 'plaster', (1.5, .36, .03), 'du')
    return g


@part('bench', fine=True)
def _():
    g = G()
    for z in (-.12, .06):
        g.box(-.7, .42, z, .7, .46, z + .15, 'planks')
    for x in (-.55, .55):
        g.box(x - .03, 0, -.14, x + .03, .42, .2, 'rust', W, 'd')
    return g


@part('curb')
def _():
    g = G()
    g.box(-.5, -.02, -.09, .5, .07, .09, 'concrete', (.95, .93, .9), 'd')
    return g, G().box(-.5, -.02, -.09, .5, .07, .09, 'concrete', (.95, .93, .9), 'dwen')


def laundry(seed):
    """Clothes on a line, 2.4 m."""
    rng = np.random.default_rng(seed)
    g = G()
    g.tube([(-1.2, 0, 0), (-.4, -.05, 0), (.4, -.05, 0), (1.2, 0, 0)], .005, 3, 'plastic', hexc(0xb0a898))
    x = -1.05
    cols = [0x9b9486, 0x5c6b7a, 0x7d4f45, 0x8a8a6a, 0x3f4650, 0xb0a48e, 0x6c5a70]
    while x < .85:
        w = rng.uniform(.3, .62)
        h = rng.uniform(.45, .95)
        c = hexc(cols[rng.integers(0, 7)])
        n, m = 6, 4
        P = np.zeros((m, n, 3))
        ph = rng.uniform(0, 6)
        for j in range(m):
            for i in range(n):
                u, v = i / (n - 1), j / (m - 1)
                P[j, i] = (x + u * w * (1 - .06 * v), -.045 - v * h, .035 * math.sin(u * 9 + ph) * (.3 + v) + .05 * v * math.sin(ph * 2))
        N = np.cross(np.gradient(P, axis=1), -np.gradient(P, axis=0)).reshape(-1, 3)
        N /= np.linalg.norm(N, axis=1, keepdims=True)
        if N[:, 2].mean() < 0:
            N = -N
        I = np.array([t for j in range(m - 1) for i in range(n - 1) for t in ([j * n + i, (j + 1) * n + i, j * n + i + 1], [j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1])])
        g.add(P.reshape(-1, 3), N, P.reshape(-1, 3)[:, :2], I, 'cloth', c)
        g.add(P.reshape(-1, 3), -N, P.reshape(-1, 3)[:, :2], I[:, [0, 2, 1]], 'cloth', c)
        x += w + rng.uniform(.04, .2)
    return g


for _k in range(3):
    PARTS[f'laundry_{_k}'] = Part(laundry(60 + _k), None, 'L', True)


@part('rail')
def _():
    """Balcony railing, 1 m long, 0.95 m high, scaled in x."""
    g = G()
    c = hexc(0x5d5a52)
    g.box(-.5, .9, -.02, .5, .94, .02, 'paint_metal', c, 'we')
    g.box(-.5, .06, -.012, .5, .085, .012, 'paint_metal', c, 'we')
    for i in range(9):
        x = -.5 + (i + .5) / 9
        g.box(x - .007, .08, -.007, x + .007, .9, .007, 'paint_metal', c, 'ud')
    f = G()
    f.box(-.5, .9, -.02, .5, .94, .02, 'paint_metal', c, 'we')
    f.box(-.5, .06, -.012, .5, .085, .012, 'paint_metal', c, 'we')
    return g, f


@part('hatch')
def _():
    """Raised frame of a tunnel shaft, 1.6 m square opening with a ladder top."""
    g = G()
    o, i, h = .95, .72, .16
    for a, b, c_, d in ((-o, -o, o, -i), (-o, i, o, o), (-o, -i, -i, i), (i, -i, o, i)):
        g.box(a, -.02, b, c_, h, d, 'concrete', W, 'd')
    for q in ([(-i, -2.2, -i), (i, -2.2, -i), (i, h, -i), (-i, h, -i)], [(i, -2.2, i), (-i, -2.2, i), (-i, h, i), (i, h, i)], [(-i, -2.2, i), (-i, -2.2, -i), (-i, h, -i), (-i, h, i)], [(i, -2.2, -i), (i, -2.2, i), (i, h, i), (i, h, -i)]):
        g.quad(*q, 'render', (.7, .65, .6))
    g.quad((-i, -2.2, i), (i, -2.2, i), (i, -2.2, -i), (-i, -2.2, -i), 'dirt', (.4, .4, .4))
    for x in (-.24, .24):
        g.cyl((x, -2.2, -i + .1), (x, .75, -i + .1), .02, n=6, layer='rust')
    for y in np.arange(-1.9, .7, .3):
        g.cyl((-.24, y, -i + .1), (.24, y, -i + .1), .014, n=5, layer='rust')
    g.obox((0, .1, o + .5), (1.7, .06, 1.5), rotm(rx=.05), 'plywood')
    return g


# No part draws two faces on the same plane.
for p_ in PARTS.values():
    p_.near = p_.near.flat()
    p_.far = p_.far and p_.far.flat()


if __name__ == '__main__':
    t = 0
    for n_, p_ in PARTS.items():
        a = len(p_.near.merged()[8])
        b = len(p_.far.merged()[8]) if p_.far else 0
        print(f'{n_:20s} near {a:5d} far {b:4d}', 'fine' if p_.fine else '')
