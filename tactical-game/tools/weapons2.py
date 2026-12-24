"""Machine guns, weapons of the red side, grenades, launcher rounds and charges. Started through weapons.py."""
import random
from gun import *

M = {}


def round_(p, x, y, z, big=False, tilt=0.0, link=True):
    """One cartridge with its link, y is the base of the case."""
    k = 1.0
    B, C, L = M['brass'], M['copper'], M['link']
    if big:
        case = [(0, 0), (6, 0), (6, 1.2), (5.2, 1.8), (6, 3), (5.8, 39), (4.3, 43), (4.3, 51), (0, 51)]
        tip = [(0, 50.5), (3.9, 50.5), (3.9, 55), (2.6, 64), (0, 71)]
        lk = [(6.1, 10), (6.7, 10), (6.7, 25), (6.1, 25)]
    else:
        case = [(0, 0), (4.8, 0), (4.8, 1), (4.1, 1.6), (4.7, 2.6), (4.5, 35.5), (3.2, 39), (3.2, 44.7), (0, 44.7)]
        tip = [(0, 44), (2.85, 44), (2.8, 48), (1.8, 54), (0, 57.4)]
        lk = [(4.8, 9), (5.3, 9), (5.3, 22), (4.8, 22)]
    s = lambda q: [(r * k, y + a) for r, a in q]
    p.turn(s(case), B, 10, x, z)
    p.turn(s(tip), C, 10, x, z)
    if link:
        p.turn(s(lk), L, 10, x, z)


def belt(p, path, y, big):
    """Cartridges along a curve in the cross plane."""
    pts = [Vector(q) for q in path]
    step = 13.2 if big else 10.4
    acc = 0.0
    for a, b in zip(pts, pts[1:]):
        l = (b - a).length
        t = acc
        while t < l:
            q = a.lerp(b, t / l)
            round_(p, q.x, y, q.y, big)
            t += step
        acc = t - l


def spline(pts, n=8):
    out = []
    P = [Vector(p) for p in pts]
    P = [P[0]] + P + [P[-1]]
    for i in range(1, len(P) - 2):
        for k in range(n):
            t = k / n
            a, b, c, d = P[i - 1:i + 3]
            out.append(.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    out.append(P[-2])
    return out


def grip(p, y, z, m, lean=24, h=100, w=28, d=44):
    """Pistol grip hanging from (y, z)."""
    a = math.tan(math.radians(lean))
    prof = [(y + d * .55, z), (y + d * .5 - a * h * .45, z - h * .5), (y + d * .42 - a * h, z - h), (y - d * .62 - a * h, z - h - 4), (y - d * .52 - a * h * .55, z - h * .5), (y - d * .6 - a * h * .2, z - h * .16), (y - d * .5, z)]
    p.pr(prof, w, m, 0, 5.5, 3)


def guard(p, y0, y1, z, drop, m, r=3.0):
    P = [(y0, z), (y0 - 2, z - drop * .7), (y0 + 8, z - drop), (y1 - 12, z - drop), (y1, z - drop * .72), (y1 + 1, z)]
    for a, b in zip(P, P[1:]):
        p.seg((0, *a), (0, *b), r, m, 10)


# ---------------------------------------------------------------- Negev
def negev():
    g = Gun('negev')
    A, S, P, R_, D, C = (M[k] for k in ('alu', 'steel', 'poly', 'rubber', 'dark', 'cloth'))
    b = g.part('body')
    # Stamped receiver with ribs, tail and grip.
    b.pr([(-104, 14), (-104, -34), (-92, -50), (205, -50), (212, -42), (212, 20), (-96, 20)], 38, S, 0, 2.2, 2)
    for s in (-1, 1):
        b.pr([(-80, -30), (-20, -30), (-14, -24), (-14, -14), (-80, -14)], 2.4, S, s * 19.4, .8)
        b.pr([(20, -44), (190, -44), (196, -38), (196, -32), (20, -32)], 2.4, S, s * 19.4, .8)
        b.cx(s * 19, s * 21.4, 4, S, -56, -6, 14)
        b.cx(s * 19, s * 21.6, 3.4, S, 6, -40, 14)
        b.cx(s * 19, s * 21.6, 3.4, S, 170, -8, 14)
        b.cx(s * 19, s * 21.2, 5, S, 196, -24, 16)
    b.bx(19, 21, 26, 168, -13, -2, D)
    b.bx(19.4, 34, 128, 140, -13, -2, S, 2, 2)
    b.cx(30, 46, 6, P, 134, -7.5, 14)
    b.bx(-31, -18, 58, 134, 2, 6, S, 1)
    b.bx(-31, 20, 56, 62, 2, 18, S, 1)
    b.bx(-31, 20, 126, 134, 2, 18, S, 1)
    # Ejection opening below on the right.
    b.bx(17, 20.4, 60, 118, -34, -18, D)
    b.pr([(52, -38), (124, -38), (124, -34), (52, -34)], 3, S, 20)
    grip(b, -26, -49, P, 22, 98, 30, 42)
    guard(b, -8, 44, -50, 34, P, 3.2)
    b.pr([(6, -50), (13, -50), (12, -62), (5, -72), (1, -73), (6, -62)], 6, S)
    b.cx(-23, 23, 4.6, P, -40, -38, 16)
    # Folding stock.
    b.pr([(-104, 14), (-118, 12), (-122, -30), (-104, -34)], 30, S, 0, 2)
    b.cx(-19, 19, 6, S, -114, -9, 16)
    for z0, z1 in ((4, 2), (-24, -58)):
        b.seg((0, -114, z0), (0, -322, z1), 8.4, S, 18)
    b.seg((0, -210, -39), (0, -212, 2), 6, S, 14)
    b.pr([(-318, 16), (-318, -98), (-330, -108), (-344, -104), (-350, -60), (-350, 14), (-340, 22)], 34, R_, 0, 5, 3)
    for i in range(9):
        b.bx(-14, 14, -351.5, -349, -84 + i * 11, -79 + i * 11, R_)
    b.pr([(-230, 10), (-318, 12), (-318, 20), (-240, 18)], 26, P, 0, 3, 2)
    # Barrel, gas system, front sight, muzzle.
    b.turn([(0, 204), (15, 204), (15, 238), (11.5, 246), (10.5, 330), (9.4, 360), (9.4, 640), (0, 640)], S, 28)
    b.turn([(3.2, 662), (10.8, 662), (11.6, 660), (11.6, 634), (9.2, 630), (3.2, 634)], S, 24)
    for i in range(5):
        t = math.radians(90 + (i - 2) * 50)
        b.bx(math.cos(t) * 10.4 - 1.4, math.cos(t) * 10.4 + 1.4, 639, 656, math.sin(t) * 10.4 - 1.4, math.sin(t) * 10.4 + 1.4, D)
    b.cy(206, 498, 9.5, S, 0, -28, 22)
    b.pr([(476, 11), (514, 11), (512, -14), (506, -40), (484, -40), (478, -14)], 25, S, 0, 3, 2)
    b.cy(506, 530, 7.6, S, 0, -28, 18)
    b.cx(-16, 16, 4, S, 522, -28, 12)
    b.pr([(480, 10), (508, 10), (502, 46), (488, 46)], 15, S, 0, 2)
    for s in (-1, 1):
        b.pr([(486, 44), (504, 44), (503, 74), (499, 80), (491, 80), (487, 74)], 2.6, S, s * 7.6)
    b.cz(44, 75, 1.35, S, 0, 495, 10)
    b.cz(44, 60, 2.6, S, 0, 495, 10)
    # Handguard with a lower grip and rails.
    b.pf([(-27, -4), (-29, -12), (-29, -36), (-23, -52), (-13, -60), (13, -60), (23, -52), (29, -36), (29, -12), (27, -4), (21, -2), (21, -14), (-21, -14), (-21, -2)], 212, 396, P, 2.4, 2)
    for i in range(7):
        b.pf([(-24.4, -50), (-14, -61.5), (14, -61.5), (24.4, -50), (24.4, -47), (-24.4, -47)], 226 + i * 23, 234 + i * 23, P)
    for s in (-1, 1):
        b.rail(300, 392, 38.5, A, 0, 90 * s)
        for i in range(4):
            b.bx(s * 28.6 - 1, s * 28.6 + 1, 222 + i * 18, 232 + i * 18, -30, -14, D)
    # Carrying handle folded to the left.
    b.turn([(15, 216), (19, 216), (19, 236), (15, 236)], S, 28)
    b.seg((-16, 226, 8), (-40, 226, 30), 5, S, 14)
    b.seg((-40, 222, 30), (-40, 240, 30), 5.6, S, 14)
    b.cy(238, 336, 11.5, P, -40, 30, 20)
    for i in range(8):
        b.turn([(11, 246 + i * 11), (12.6, 246 + i * 11), (12.6, 250 + i * 11), (11, 250 + i * 11)], P, 20, -40, 30)
    # Folded bipod.
    b.pf([(-20, -52), (20, -52), (20, -38), (-20, -38)], 458, 478, S, 2)
    for s in (-1, 1):
        b.seg((s * 15, 470, -50), (s * 21, 236, -66), 5.6, S, 14, 4.6)
        b.seg((s * 21, 262, -65), (s * 21.6, 222, -66.5), 6.8, S, 14)
        b.bx(s * 22 - 8, s * 22 + 8, 206, 222, -76, -58, S, 3, 2)
    # Rear sight between ears.
    b.bx(-12, 12, -92, -58, 18, 46, S, 2, 2)
    for s in (-1, 1):
        b.pr([(-90, 44), (-60, 44), (-64, 66), (-70, 82), (-82, 82), (-87, 66)], 2.6, S, s * 10.4)
    b.bx(-6, 6, -78, -75.4, 44, 66, S)
    b.turn([(1.9, -79), (6.6, -79), (7, -78), (7, -75.4), (6.6, -74.6), (1.9, -74.6)], S, 28, 0, 75)
    b.cx(12, 19, 5.4, S, -76, 52, 16)
    # Feed cover, hinged in front.
    c = g.part('cover')
    c.pf([(-23, 19), (23, 19), (24, 24), (24, 36), (17, 45), (-17, 45), (-24, 36), (-24, 24)], -48, 196, S, 2, 2)
    c.pf([(-23, 20), (23, 20), (22, 30), (14, 38), (-14, 38), (-22, 30)], -58, -47, S, 2)
    c.rail(-30, 178, 53.5, A)
    c.cx(-26, 26, 4, S, 188, 24, 14)
    c.bx(-9, 9, -66, -52, 30, 38, S, 2, 2)
    # Soft belt bag with a stiff top.
    k = g.part('mag')
    k.pf([(-26, -52), (26, -52), (30, -60), (30, -66), (-34, -66), (-34, -60)], 48, 146, P, 2, 2)
    k.pf([(-37, -64), (32, -64), (37, -78), (39, -110), (35, -150), (20, -166), (-22, -166), (-40, -150), (-45, -112), (-42, -78)], 42, 152, C, 9, 3)
    k.bx(-47, -20, 68, 126, -118, -80, C, 5, 3)
    k.bx(-10, 14, 40.5, 153.5, -150, -76, C, 1.5)
    for z in (-96, -132):
        k.pf([(-45.8, z - 5), (40, z - 5), (40, z + 5), (-45.8, z + 5)], 41, 153, P, 1.5)
    k.bx(-40, -24, 60, 134, -64, -44, P, 3, 2)
    h = g.part('belt')
    belt(h, spline([(4, 14), (-10, 14), (-23, 13), (-32, 4), (-35, -10), (-35, -26), (-33, -42), (-31, -54)], 10), 70, False)
    g.meta = dict(muzzle=[0, 0, -.664], eject=[.024, -.026, -.09], sight=.075, front=-.495, rear=.077, stock=[0, -.03, .35], grip=[0, -.092, .046], fore=[0, -.062, -.31], mag=[0, -.11, -.097], cover=[0, .024, -.188], length=1.014)
    return g


# ---------------------------------------------------------------- MAG
def mag():
    g = Gun('mag')
    S, P, R_, D, C, W = (M[k] for k in ('steel', 'poly', 'rubber', 'dark', 'cloth', 'wood'))
    b = g.part('body')
    b.pr([(-166, 26), (-166, -40), (-150, -52), (-62, -56), (216, -56), (222, -48), (222, 28), (-158, 32)], 44, S, 0, 2.4, 2)
    for s in (-1, 1):
        b.pr([(-140, -48), (206, -48), (206, -42), (-140, -42)], 2.6, S, s * 22.4, .8)
        b.pr([(-140, 14), (30, 14), (30, 20), (-140, 20)], 2.6, S, s * 22.4, .8)
        for y, z in ((-130, -20), (-96, 6), (-40, -34), (20, 4), (60, -36), (120, -30), (150, 6), (196, -36), (204, 8)):
            b.cx(s * 22, s * 24, 3.2, S, y, z, 12)
        b.cx(s * 22, s * 25, 6, S, 206, -14, 16)
    b.bx(22, 24, 44, 178, -16, -8, D)
    b.bx(22, 40, 150, 164, -18, -6, S, 2, 2)
    b.seg((36, 157, -12), (62, 157, -20), 6.2, S, 14, 7.4)
    b.bx(21, 24.4, 78, 142, -40, -22, D)
    grip(b, -30, -55, P, 19, 104, 31, 46)
    guard(b, -10, 44, -56, 36, S, 3.2)
    b.pr([(4, -56), (12, -56), (11, -68), (4, -78), (-1, -79), (5, -68)], 7, S)
    b.cx(-25, 25, 5, S, -36, -44, 16)
    # Buttstock.
    b.pr([(-164, 26), (-178, 27), (-200, 24), (-260, 26), (-388, 22), (-398, 14), (-402, -30), (-398, -104), (-386, -112), (-330, -82), (-262, -60), (-198, -50), (-166, -42)], 41, P, 0, 8, 3)
    b.pr([(-390, 18), (-406, 14), (-411, -30), (-407, -104), (-390, -110)], 38, S, 0, 3, 2)
    b.cx(-21.6, 21.6, 6, S, -186, -12, 16)
    b.seg((-21, -330, -30), (-27, -330, -30), 5, S, 14)
    # Barrel.
    b.turn([(0, 214), (20, 214), (20, 246), (16.5, 252), (15, 380), (13.4, 400), (11.4, 700), (11.4, 772), (0, 772)], S, 30)
    b.turn([(4, 834), (11.6, 834), (12.4, 832), (12.4, 786), (14, 780), (14, 768), (4, 768)], S, 26)
    for i in range(5):
        t = math.radians(i * 72 + 18)
        b.bx(math.cos(t) * 11.4 - 1.5, math.cos(t) * 11.4 + 1.5, 790, 828, math.sin(t) * 11.4 - 1.5, math.sin(t) * 11.4 + 1.5, D)
    # Gas cylinder and regulator.
    b.cy(218, 520, 13.6, S, 0, -40, 26)
    for i in range(3):
        b.turn([(13, 300 + i * 70), (15.4, 300 + i * 70), (15.4, 306 + i * 70), (13, 306 + i * 70)], S, 26, 0, -40)
    b.pr([(508, 12), (546, 12), (548, -20), (548, -60), (508, -60), (506, -20)], 31, S, 0, 4, 2)
    b.turn([(0, 546), (17, 546), (18, 548), (18, 566), (13, 570), (13, 582), (0, 582)], S, 28, 0, -40)
    for i in range(12):
        t = math.radians(i * 30)
        b.bx(math.cos(t) * 17.6 - 1.2, math.cos(t) * 17.6 + 1.2, 549, 565, -40 + math.sin(t) * 17.6 - 1.2, -40 + math.sin(t) * 17.6 + 1.2, S)
    # Front sight.
    b.turn([(11, 728), (17, 728), (17, 762), (11, 762)], S, 26)
    b.pr([(732, 14), (758, 14), (752, 56), (738, 56)], 13, S, 0, 2)
    for s in (-1, 1):
        b.pr([(736, 54), (754, 54), (753, 84), (749, 92), (741, 92), (737, 84)], 2.8, S, s * 8)
    b.bx(-8, 8, 737, 753, 52, 57, S)
    b.cz(56, 86, 1.6, S, 0, 745, 10)
    b.cz(56, 70, 3, S, 0, 745, 10)
    # Carrying handle.
    b.turn([(19, 222), (24.5, 222), (24.5, 242), (19, 242)], S, 28)
    b.seg((14, 232, 16), (32, 232, 44), 6, S, 14)
    b.seg((32, 226, 44), (32, 262, 50), 6, S, 14)
    b.seg((32, 258, 49), (32, 362, 62), 13.5, P, 20)
    b.seg((32, 360, 62), (32, 372, 63.5), 8, S, 14)
    # Folded bipod.
    b.pf([(-24, -72), (24, -72), (24, -54), (-24, -54)], 512, 536, S, 3, 2)
    for s in (-1, 1):
        b.seg((s * 18, 524, -64), (s * 22, 262, -70), 6.6, S, 14, 5.4)
        b.pr([(262, -61), (232, -58), (226, -66), (232, -80), (262, -79)], 13, S, s * 22.4, 2.5, 2)
    # Rear leaf sight, standing.
    b.pf([(-15, 30), (15, 30), (17, 36), (17, 46), (-17, 46), (-17, 36)], -92, -52, S, 2)
    for s in (-1, 1):
        b.pr([(-78, 44), (-64, 44), (-66, 96), (-76, 96)], 3, S, s * 10.5)
    b.bx(-12, 12, -76, -66, 92, 97, S)
    b.bx(-10, 10, -73.4, -70.4, 72, 82.4, S)
    b.turn([(2, -74), (6.6, -74), (7, -73.2), (7, -70.6), (6.6, -70), (2, -70)], S, 28, 0, 86)
    b.cx(-21, -15, 5.6, S, -72, 40, 16)
    # Feed tray and cover.
    b.bx(-44, -20, 66, 152, 24, 29, S, 1)
    b.bx(-44, 20, 62, 68, 24, 38, S, 1)
    b.bx(-44, 20, 150, 156, 24, 38, S, 1)
    c = g.part('cover')
    c.pf([(-24, 28), (24, 28), (26, 33), (26, 48), (19, 58), (-19, 58), (-26, 48), (-26, 33)], -34, 206, S, 2.6, 2)
    c.pf([(-14, 56), (14, 56), (12, 61), (-12, 61)], 0, 150, S, 1)
    c.bx(-41, -25, 70, 148, 36, 48, S, 3, 2)
    c.pf([(-24, 29), (24, 29), (22, 42), (12, 50), (-12, 50), (-22, 42)], -48, -33, S, 2)
    c.cx(-29, 29, 5, S, 198, 34, 16)
    for s in (-1, 1):
        c.bx(s * 27 - 4, s * 27 + 4, -40, -20, 36, 46, S, 2, 2)
    k = g.part('mag')
    k.pf([(-96, -40), (-30, -40), (-27, -52), (-26, -120), (-34, -138), (-92, -138), (-101, -120), (-100, -52)], 58, 160, C, 9, 3)
    k.pf([(-101, -46), (-26, -46), (-24, -40), (-32, -33), (-92, -33), (-102, -40)], 55, 163, C, 4, 3)
    k.bx(-104, -24, 98, 120, -142, -34, P, 1.5)
    k.bx(-34, -21, 74, 144, -58, -30, S, 2, 2)
    h = g.part('belt')
    belt(h, spline([(6, 36), (-10, 36), (-28, 36), (-44, 33), (-56, 22), (-62, 6), (-64, -12), (-64, -30), (-64, -44)], 10), 80, True)
    g.meta = dict(muzzle=[0, 0, -.836], eject=[.0, -.05, -.11], sight=.086, front=-.745, rear=.072, stock=[0, -.04, .41], grip=[0, -.098, .05], fore=[0, -.074, -.36], mag=[-.063, -.09, -.109], cover=[0, .034, -.198], length=1.245)
    return g


# ---------------------------------------------------------------- red side
def image_mat(name, color, normal, rough=None, metal=None, arm=None, wear=0.0, dust=.6):
    m = gm(name, (.5, .5, .5), 0, .5, wear, grain=0, dust=dust)
    t = m.node_tree
    b = t.nodes['Principled BSDF']

    def im(path, cs):
        i = t.nodes.new('ShaderNodeTexImage')
        i.image = path if not isinstance(path, str) else bpy.data.images.load(path)
        i.image.colorspace_settings.name = cs
        return i.outputs[0]
    t.links.new(im(color, 'sRGB'), b.inputs['Base Color'])
    if arm:
        s = t.nodes.new('ShaderNodeSeparateColor')
        t.links.new(im(arm, 'Non-Color'), s.inputs[0])
        t.links.new(s.outputs[1], b.inputs['Roughness'])
        t.links.new(s.outputs[2], b.inputs['Metallic'])
    else:
        t.links.new(im(rough, 'Non-Color'), b.inputs['Roughness'])
        t.links.new(im(metal, 'Non-Color'), b.inputs['Metallic'])
    n = t.nodes.new('ShaderNodeNormalMap')
    t.links.new(im(normal, 'Non-Color'), n.inputs['Color'])
    t.links.new(n.outputs[0], b.inputs['Normal'])
    return m


def red():
    g = Gun('red')
    S, P, D, W, X, C = (M[k] for k in ('steel', 'poly', 'dark', 'wood', 'rust', 'cloth'))
    # AK from the scanned set of textures of the model, true length 880 mm.
    o = [q for q in import_any(f'{CACHE}/oga/akm54.blend') if q.type == 'MESH' and q.name.startswith('AKM')][0]
    img = {i.name.split('_')[1].split('.')[0]: i for i in bpy.data.images if i.name.startswith('Material_')}
    o.data.materials.clear()
    o.data.materials.append(image_mat('ak', img['BaseColor'], img['Normal'], img['Roughness'], img['Metallic'], dust=.35))
    bpy.context.view_layer.update()
    o.data.transform(o.matrix_world)
    o.matrix_world = Matrix.Identity(4)
    v = np.array([q.co for q in o.data.vertices])
    tip = v[v[:, 1] > v[:, 1].max() - .02]
    c = (tip.min(0) + tip.max(0)) / 2
    k = .88 / (v[:, 1].max() - v[:, 1].min())
    o.matrix_world = Matrix.Scale(k, 4) @ Matrix.Translation((-c[0], .130, -c[2]))
    g.part('AK47').merge(o)
    print('ak bore', c, 'scale', k, 'muzzle', (v[:, 1].max() + .13) * k)
    bpy.data.objects.remove(o)
    # Pistol with wooden grips.
    d = f'{PH}/model/service_pistol'
    before = set(bpy.data.images)
    q = {x.name: x for x in import_gltf(f'{d}/service_pistol.gltf') if x.type == 'MESH'}
    bpy.context.view_layer.update()
    T = [i for i in bpy.data.images if i not in before]
    f = lambda s: next(i for i in T if s in i.name)
    pm = image_mat('pistol', f('diff'), f('nor'), arm=f('metal'), dust=.4)
    pb = q['service_pistol_pistol_a']
    v = np.array([pb.matrix_world @ a.co for a in pb.data.vertices])
    tip = v[v[:, 0] > v[:, 0].max() - .004]
    c = (tip.min(0) + tip.max(0)) / 2
    print('pistol bore', c, v.min(0), v.max(0))
    zb = c[2] - .004
    for n in ('pistol_a', 'slide_a', 'hammer_a', 'trigger_a'):
        x = q[f'service_pistol_{n}']
        x.data.materials.clear()
        x.data.materials.append(pm)
        x.matrix_world = Matrix.Rotation(math.radians(90), 4, 'Z') @ Matrix.Translation((-.052, -c[1], -zb)) @ x.matrix_world
        g.part('PISTOL' if n != 'slide_a' else 'PISTOL_SLIDE').merge(x)
    for x in q.values():
        bpy.data.objects.remove(x)
    # Shoulder launcher: steel tube, wooden shield, two grips, flared rear.
    p = g.part('RPG')
    p.turn([(20.5, 306), (24, 306), (25, 303), (25, 292), (22.6, 288), (22.6, -300), (24, -306), (24, -470), (27, -520), (44, -600), (52, -640), (53, -648), (50, -650), (41, -602), (22, -520), (20.5, -470)], S, 44)
    p.turn([(24, -58), (33, -64), (37, -84), (38, -160), (36, -240), (31, -310), (24, -330)], W, 40)
    for y in (-60, -322):
        p.turn([(22, y - 6), (33 if y == -60 else 28, y - 6), (33 if y == -60 else 28, y + 6), (22, y + 6)], S, 40)
    p.pr([(-26, -20), (44, -20), (44, -44), (30, -56), (-20, -56), (-32, -44)], 24, S, 0, 3, 2)
    grip(p, -14, -54, W, 14, 92, 28, 40)
    guard(p, -2, 40, -55, 34, S, 3)
    p.pr([(8, -55), (15, -55), (14, -66), (8, -76), (4, -76), (9, -66)], 6, S)
    p.pr([(-176, -30), (-132, -30), (-136, -52), (-172, -52)], 22, S, 0, 3, 2)
    grip(p, -156, -50, W, 4, 88, 27, 38)
    p.bx(-32, -20, -40, 40, 4, 22, S, 2, 2)
    for y, h, w in ((222, 60, 7), (12, 66, 9)):
        p.bx(-9, 9, y - 12, y + 12, 20, 30, S, 2)
        for s in (-1, 1):
            p.pr([(y - 5, 28), (y + 5, 28), (y + 4, h + 12), (y - 4, h + 12)], 2.6, S, s * w)
        if y == 222:
            p.cz(28, 68, 1.6, S, 0, y, 10)
        else:
            p.bx(-8, 8, y - 1.4, y + 1.4, 28, 62, S)
            p.bx(-8, -1.6, y - 1.4, y + 1.4, 61, 68, S)
            p.bx(1.6, 8, y - 1.4, y + 1.4, 61, 68, S)
    p.pf([(-3, 24), (3, 24), (3, 27), (-3, 27)], -290, 210, C)
    r = g.part('ROCKET')
    r.turn([(0, 250), (19, 250), (19.6, 262), (19.6, 380), (23, 392), (30, 420), (42, 462), (42.6, 474), (42.6, 500), (41, 508), (28, 590), (17, 650), (14, 656), (13.6, 676), (9, 690), (6.5, 714), (0, 716)], M['olive'], 40)
    r.turn([(42.4, 478), (43.4, 478), (43.4, 494), (42.4, 494)], S, 40)
    r.turn([(13.4, 657), (15, 657), (15, 675), (13.4, 675)], S, 28)
    for i in range(6):
        t = math.radians(i * 60)
        r.cy(384, 392, 3.4, D, math.cos(t) * 21, math.sin(t) * 21, 10)
    # Improvised submachine gun: water pipe, welds, wire stock.
    p = g.part('CARLO')
    rng = random.Random(4)
    p.turn([(0, -112), (17, -112), (20, -108), (20, 150), (18.4, 152), (0, 152)], X, 28)
    p.turn([(17, 148), (22.4, 148), (22.4, 166), (17, 166)], X, 28)
    p.turn([(12.6, 150), (15.4, 150), (15.4, 330), (12.6, 330)], X, 26)
    p.turn([(4.6, 356), (8.2, 356), (8.2, 150), (4.6, 150)], S, 20)
    p.turn([(8, 324), (15.8, 324), (15.8, 332), (8, 332)], X, 26)
    for i in range(6):
        for j in range(6):
            t = math.radians(j * 60 + (i % 2) * 30)
            p.seg((math.cos(t) * 14.6, 184 + i * 24, math.sin(t) * 14.6), (math.cos(t) * 15.8, 184 + i * 24, math.sin(t) * 15.8), 4.6, D, 12)
    p.bx(17.6, 20.6, 36, 92, -4, 12, D)
    p.bx(18.8, 20.4, -84, 34, 3, 9, D)
    p.seg((18, 24, 6), (46, 24, 8), 5, S, 12)
    p.pr([(-66, -16), (96, -16), (96, -34), (-60, -38), (-70, -30)], 28, X, 0, 1.2)
    p.pr([(38, -30), (84, -30), (84, -76), (38, -76)], 34, X, 0, 1)
    p.pr([(43, -70), (79, -70), (76, -240), (40, -240)], 24, S, 0, 1.5)
    p.pr([(38, -238), (80, -238), (80, -245), (38, -245)], 28, S, 0, 1)
    grip(p, -32, -36, P, 25, 94, 29, 40)
    guard(p, -6, 38, -36, 32, X, 2.8)
    p.pr([(6, -36), (13, -36), (12, -48), (6, -58), (2, -58), (7, -48)], 5, S)
    for s in (-1, 1):
        p.seg((s * 13, -98, -8), (s * 13, -128, -8), 5, X, 12)
        p.seg((s * 13, -126, -8), (s * 13, -318, -26), 4.6, X, 12)
        p.seg((s * 13, -318, -26), (s * 10, -334, -92), 4.6, X, 12)
    p.seg((-13, -318, -26), (13, -318, -26), 4.6, X, 12)
    p.seg((-11, -334, -92), (11, -334, -92), 4.8, X, 12)
    p.bx(-1.4, 1.4, 338, 350, 12, 32, X)
    p.bx(-8, 8, 334, 354, 7, 14, X)
    p.bx(-7, 7, -96, -86, 18, 26, X)
    p.bx(-7, -1.4, -93, -90, 25, 31, X)
    p.bx(1.4, 7, -93, -90, 25, 31, X)
    # Weld beads.
    def bead(a, b, n):
        a, b = Vector(a), Vector(b)
        for i in range(n):
            q_ = a.lerp(b, (i + .5) / n)
            r_ = rng.uniform(1.5, 2.6)
            p.bx(q_.x - r_, q_.x + r_, q_.y - r_ * 1.3, q_.y + r_ * 1.3, q_.z - r_, q_.z + r_, S, r_ * .7, 2)
    for s in (-1, 1):
        bead((s * 14.4, -60, -15.5), (s * 14.4, 94, -15.5), 30)
        bead((s * 17.2, 39, -32), (s * 17.2, 83, -32), 10)
        bead((s * 14, -112, -8), (s * 12, -96, -10), 4)
    bead((-13, 37, -33), (13, 37, -33), 7)
    for i in range(18):
        t = math.radians(i * 20)
        q_ = (math.cos(t) * 21, 167, math.sin(t) * 21)
        bead(q_, q_, 1)
    g.meta = {
        'AK47': dict(muzzle=[0, 0, -.545], sight=.058, grip=[0, -.075, .055], fore=[0, -.03, -.235], stock=[0, -.05, .335], mag=[0, -.14, -.12]),
        'PISTOL': dict(muzzle=[0, 0, -.122], sight=.014, grip=[0, -.06, .055], fore=[0, -.07, .045], stock=[0, 0, .1]),
        'RPG': dict(muzzle=[0, 0, -.31], back=[0, 0, .65], sight=.068, grip=[0, -.1, .03], fore=[0, -.095, .16], stock=[0, -.03, .2]),
        'CARLO': dict(muzzle=[0, 0, -.357], sight=.031, grip=[0, -.08, .05], fore=[0, -.014, -.24], stock=[0, -.05, .33], mag=[0, -.16, -.06]),
    }
    return g


# ---------------------------------------------------------------- grenades, launcher rounds, charges
def lever(p, r, h, top):
    """Fuze head, safety lever, ring and pin on top of a body with radius r. Built standing along z, top = height of the neck."""
    S, B = M['steel'], M['bright']
    p.lathe([(0, (top - 4) * MM), (9.5 * MM, (top - 4) * MM), (9.5 * MM, (top + 4) * MM), (7.4 * MM, (top + 6) * MM), (7.4 * MM, (top + 20) * MM), (0, (top + 20) * MM)], 20, S)
    p.bx(-7, 9, -6, 6, top + 12, top + 24, S, 1.5)
    path = [(4, top + 25), (12, top + 24), (r * .82, top + 10), (r + 3.4, top - 14), (r + 4.4, top - h * .3), (r + 3.6, top - h * .62)]
    for a, b in zip(path, path[1:]):
        x0, z0, x1, z1 = *a, *b
        l = math.hypot(x1 - x0, z1 - z0)
        ang = math.atan2(-(z1 - z0), x1 - x0)
        p.box(((x0 + x1) / 2 * MM, 0, (z0 + z1) / 2 * MM), ((l + 1.4) * MM, 12 * MM, 1.5 * MM), B, (0, ang, 0))
    c = Vector((-13, 0, top + 11))
    ring = [((c.x + math.cos(t) * 3) * MM, (math.cos(t) * 11 + 16) * MM * -1, (c.z + math.sin(t) * 11 - 8) * MM) for t in [i * math.pi / 9 for i in range(19)]]
    p.tube(ring, 1.1 * MM, 6, B)
    p.seg((-6, 0, top + 16), (-6, -13, top + 12), 1.0, B, 6)


def gear():
    g = Gun('gear')
    O, S, B, D, P, Y, W_, R_, T, C, GO = (M[k] for k in ('olive', 'steel', 'bright', 'dark', 'poly', 'yellow', 'white', 'red', 'tan', 'cloth', 'gold'))
    s = lambda q: [(r * MM, z * MM) for r, z in q]
    p = g.part('FRAG')
    p.lathe(s([(0, -44), (14, -43), (24, -37), (29.6, -26), (31, -10), (31, 6), (28.6, 20), (22, 31), (13, 37), (10.6, 41), (0, 41)]), 36, O)
    p.lathe(s([(30.9, -5), (31.5, -4.6), (31.5, 1.6), (30.9, 2)]), 36, Y)
    p.lathe(s([(30, -14), (31.7, -13.6), (31.7, -12.4), (30, -12)]), 36, O)
    lever(p, 30, 80, 42)
    p = g.part('SMOKE')
    p.lathe(s([(0, -72), (29, -72), (31, -70), (31, 62), (29, 66), (12, 68), (11, 71), (0, 71)]), 36, M['grey'])
    for z0, z1, m in ((28, 40, W_), (-60, -56, W_)):
        p.lathe(s([(30.9, z0), (31.5, z0 + .3), (31.5, z1 - .3), (30.9, z1)]), 36, m)
    for z in (-66, 58):
        p.lathe(s([(30.8, z), (32.2, z + .6), (32.2, z + 2.4), (30.8, z + 3)]), 36, S)
    for i in range(4):
        t = math.radians(45 + i * 90)
        p.cz(66, 67.4, 3, D, math.cos(t) * 20, math.sin(t) * 20, 12)
    lever(p, 30, 110, 72)
    p = g.part('STUN')
    p.lathe(s([(0, -52), (19, -52), (19, 48), (10, 50), (10, 53), (0, 53)]), 28, S)
    for z0, z1 in ((-62, -46), (38, 52)):
        p.lathe(s([(0, z0), (23, z0), (25, z0 + 2), (25, z1 - 2), (23, z1), (0, z1)]), 6, S, smooth=False)
    for k in range(3):
        for i in range(6):
            t = math.radians(i * 60 + k * 30)
            c, q = math.cos(t), math.sin(t)
            p.seg((c * 18.4, q * 18.4, -28 + k * 24), (c * 19.5, q * 19.5, -28 + k * 24), 5.2, D, 14)
    p.lathe(s([(19, 30), (19.7, 30.4), (19.7, 35), (19, 35.4)]), 28, Y)
    lever(p, 23, 90, 54)
    # Launcher rounds, standing on their base.
    def shell(n, nose, body, mark):
        p = g.part(n)
        p.lathe(s([(0, 0), (22, 0), (22, 2.4), (19.4, 3.4), (20.2, 5), (20.2, 46), (18, 47), (0, 47)]), 32, M['alu'] if n != 'R40_HE' else B)
        p.lathe(s([(0, 44), (19.4, 44), (19.8, 45)] + nose), 32, body)
        p.lathe(s([(19.7, 50), (20.4, 50.4), (20.4, 54), (19.7, 54.4)]), 32, M['copper'])
        p.lathe(s([(19.8, 58), (20.15, 58.2), (20.15, 63), (19.8, 63.2)]), 32, mark)
    shell('R40_HE', [(19.8, 70), (17.6, 82), (12.4, 93), (5, 98.6), (0, 99)], GO, O)
    shell('R40_SMOKE', [(19.8, 86), (18, 92), (15, 95), (15, 98), (0, 98.6)], M['grey'], W_)
    shell('R40_ILLUM', [(19.8, 116), (19, 120), (16, 122), (0, 122.6)], W_, D)
    # Charge: flat strips on a frame with a small box, seen from the front (facing -y). Generic prop, no real build.
    p = g.part('CHARGE')
    for x in (-1, 1):
        p.bx(x * 92 - 22, x * 92 + 22, -14, 6, -210, 210, T, 4, 2)
        p.bx(x * 92 - 24, x * 92 + 24, -15, 7, -130, -112, P, 1.5)
        p.bx(x * 92 - 24, x * 92 + 24, -15, 7, 112, 130, P, 1.5)
    for z in (-1, 1):
        p.bx(-74, 74, -10, 4, z * 188 - 18, z * 188 + 18, T, 4, 2)
    p.bx(-74, 74, -8, 4, -22, 22, T, 4, 2)
    p.bx(-34, 34, -34, -6, -44, 44, O, 4, 2)
    p.bx(-22, 22, -36, -33, 8, 32, D, 1)
    p.cyl((14 * MM, -34 * MM, -18 * MM), (14 * MM, -39 * MM, -18 * MM), 5.5 * MM, None, 16, R_)
    p.cyl((-12 * MM, -34 * MM, -18 * MM), (-12 * MM, -40 * MM, -18 * MM), 7 * MM, None, 16, P)
    for x in (-1, 1):
        p.tube([(x * 30 * MM, -26 * MM, -30 * MM), (x * 52 * MM, -24 * MM, -52 * MM), (x * 84 * MM, -18 * MM, -66 * MM)], 2.4 * MM, 8, R_ if x > 0 else D, cap=True)
    p.tube([(24 * MM, -20 * MM, 44 * MM), (24 * MM, -22 * MM, 110 * MM)], 1.6 * MM, 6, D, cap=True)
    p = g.part('REMOTE')
    p.bx(-22, 22, -11, 11, -48, 48, O, 4, 3)
    p.bx(-14, 14, -13, -10, 16, 38, D, 1)
    p.cyl((0, -11 * MM, -6 * MM), (0, -17 * MM, -6 * MM), 8 * MM, None, 18, R_)
    p.bx(-12, 12, -12.6, -10, -34, -24, P, 1)
    p.tube([(14 * MM, 0, 46 * MM), (14 * MM, 0, 104 * MM)], [3.4 * MM, 2.2 * MM], 10, R_ if False else P, cap=True)
    return g


BUILDERS = dict(negev=negev, mag=mag, red=red, gear=gear)
