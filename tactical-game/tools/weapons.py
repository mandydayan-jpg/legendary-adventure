"""All weapons and sights of the foundation stage.
usage: python weapons.py <m4|optics|launcher|negev|mag|red|gear> [texture size] [samples]     size 0 = only a quick preview without textures"""
import sys
from gun import *

M = {}
RAIL = 31.0        # top of the receiver rail above the bore of the M4
AXIS = 41.5        # optical axis above the rail


# ---------------------------------------------------------------- M4
def m4():
    g = Gun('m4')
    src = {o.name.split('.')[0]: o for o in import_any(f'{CACHE}/oga/x_m4a1_0/M4A1/M4A1.fbx') if o.type == 'MESH'}
    bpy.context.view_layer.update()
    im = bpy.data.images.load(f'{CACHE}/oga/x_m4a1_0/M4A1/M4A1_Base_Color.png')
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    lum = a.reshape(h, w, 4)[..., :3].mean(2)

    def take(part, name, metal):
        """Copies a piece, finish by the brightness of the original texture: black = polymer, white = bare steel."""
        o = src[name]
        me = o.data
        uv = me.uv_layers[0].uv
        o.data.materials.clear()
        for m_ in (metal, M['poly'], M['bright']):
            o.data.materials.append(m_)
        for p in me.polygons:
            c = sum((Vector(uv[i].vector) for i in p.loop_indices), Vector((0, 0))) / len(p.loop_indices)
            v = lum[int(c.y % 1 * h) % h, int(c.x % 1 * w) % w]
            p.material_index = 1 if v < .07 else 2 if v > .6 else 0
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Translation((0, .022, -.020))
        g.part(part).merge(o)
    for n in ('Base', 'Stock', 'Firemode_Selector', 'Ejector_Lid'):
        take('body', n, M['alu'])
    for n in ('Barrel', 'Trigger'):
        take('body', n, M['steel'])
    take('mag', 'Magazine', M['alu'])
    take('charge', 'Charging_Handle', M['alu'])
    take('bolt', 'Ejector_2', M['bright'])
    for o in src.values():
        bpy.data.objects.remove(o)
    b = g.part('body')
    # Pins, selector marks and the ejection port behind the bolt.
    for y, z in ((57, -20), (-62, -21), (3, -34), (-24, -26)):
        b.cx(-13.6, 13.6, 2.6, M['steel'], y, z, 14)
    b.bx(4, 10.5, 24, 100, -5, 11, M['dark'])
    iron(g.part('iron'))
    g.meta = dict(muzzle=[0, 0, -.558], eject=[.022, .004, -.055], sight=.068, rail=[RAIL * MM, -.045], stock=[0, -.03, .30], grip=[0, -.075, .045], fore=[0, -.034, -.225], mag=[0, -.05, -.082], length=.859)
    return g


def iron(p):
    """Rear aperture sight for the receiver rail."""
    p.pf([(-10.2, RAIL - 9), (10.2, RAIL - 9), (12.5, RAIL - 3), (12.5, RAIL + 7), (10, RAIL + 9), (-10, RAIL + 9), (-12.5, RAIL + 7), (-12.5, RAIL - 3)], -64, -30, M['alu'])
    for s in (-1, 1):
        p.pr([(-62, RAIL + 7), (-34, RAIL + 7), (-39, RAIL + 30), (-43, RAIL + 45), (-52, RAIL + 45), (-56, RAIL + 30)], 2.6, M['alu'], s * 9.9)
    p.bx(-7, 7, -50, -47, RAIL + 8, RAIL + 32, M['steel'])
    p.turn([(2.5, -50.6), (7.2, -50.6), (7.6, -49.8), (7.6, -47.4), (7.2, -46.6), (2.5, -46.6)], M['steel'], 32, 0, 68)
    p.cx(11.2, 14, 3.2, M['steel'], -48, 41)
    p.cx(14, 20, 6.6, M['alu'], -48, 41, 18)
    for i in range(9):
        t = math.radians(i * 40)
        p.bx(14.6, 20.3, -48 + math.cos(t) * 6.4 - .8, -48 + math.cos(t) * 6.4 + .8, 41 + math.sin(t) * 6.4 - .8, 41 + math.sin(t) * 6.4 + .8, M['alu'])
    p.cx(-16, -11, 4, M['steel'], -40, 28, 6)


# ---------------------------------------------------------------- sights
def clamp_(p, y0, y1, w=13.5, h=5, m=None):
    """Clamp around the receiver rail, z = 0 is the top of the rail."""
    m = m or M['alu']
    p.pf([(-w, -9.4), (-9, -9.4), (-9, -5.8), (-w + 1.7, -3), (-8.8, .2), (8.8, .2), (w - 1.7, -3), (9, -5.8), (9, -9.4), (w, -9.4), (w + 1, -6), (w + 1, h - 1.5), (w - 1, h), (-w + 1, h), (-w - 1, h - 1.5), (-w - 1, -6)], y0, y1, m)


def bored(p, half, r, z, y0, y1, m, n=14):
    """Block around a round tunnel along the gun. half: right half of its outline (x, z) from the bottom to the top, both on the middle plane."""
    arc = [(math.sin(math.pi * i / n) * r, z + math.cos(math.pi * i / n) * r) for i in range(n + 1)]
    for s in (1, -1):
        q = [(s * a, b) for a, b in half + arc]
        p.pf(q if s > 0 else q[::-1], y0, y1, m)


def optics():
    g = Gun('optics')
    A, S, D, R_, B = M['alu'], M['steel'], M['dark'], M['rubber'], M['bright']
    # EOTech: window under a hood, batteries across the front, buttons at the rear.
    p = g.part('EOTECH')
    clamp_(p, -46, 40, 13.5, 8)
    p.cx(14, 21, 5.5, S, 14, -4, 6)
    p.cx(21, 23.5, 7.5, A, 14, -4, 16)
    p.pf([(-22, 6), (22, 6), (24, 9), (24, 21), (21.5, 24), (-21.5, 24), (-24, 21), (-24, 9)], -68, 40, A)
    p.pf([(-23, 5), (23, 5), (26, 9), (26, 20), (22, 24.6), (8, 25.4), (0, 24.8), (-8, 25.4), (-22, 24.6), (-26, 20), (-26, 9)], 38, 71, A)
    p.bx(-26.8, 26.8, 45, 47, 9, 21, D)
    p.pr([(70, 8), (74, 10), (74, 19), (70, 22)], 26, A)
    p.frame(-50, 16, 34, 28.5, 7, 3.4, 40.5, A, foot=True, tb=3.5)
    p.frame(-53, -49, 35.5, 30, 7.5, 3.6, 40.5, A, foot=True, tb=3.5)
    for s in (-1, 1):
        for i in range(3):
            p.bx(s * 20.9 - .5, s * 20.9 + .5, -40 + i * 16, -30 + i * 16, 32, 46, D)
        p.bx(s * 7 - 5, s * 7 + 5, -70.5, -67.5, 11, 18, R_, 1.2, 2)
    for y in (-46, -30):
        p.screw((23.6, y, 15), (25.2, y, 15), 4.2, S, D)
    # Mepro M5: broad window in a box, battery tube on the left.
    p = g.part('M5')
    clamp_(p, -34, 34, 13.5, 9)
    p.cx(-22, -14, 5, S, 0, -3, 6)
    p.pf([(-15, 8), (15, 8), (20, 13), (21, 26), (-21, 26), (-20, 13)], -46, 44, A)
    p.frame(-44, 46, 35, 22.5, 3.5, 3.6, 41.5, A, foot=True, tb=4.5)
    p.frame(46, 55, 36.5, 24, 4, 2.4, 41.5, A, foot=True, tb=4)
    p.frame(-49, -44, 36, 23.5, 4, 3.8, 41.5, A, foot=True, tb=4)
    p.pr([(-30, 56), (34, 56), (28, 59.5), (-24, 59.5)], 15, A)
    p.cy(-36, 30, 9.4, A, -29, 20)
    p.bx(-26, -18, -34, 28, 12, 27, A, 1.5)
    p.cy(30, 41, 10.4, A, -29, 20, 20)
    p.cy(-40, -36, 8.6, A, -29, 20, 20)
    for i in range(12):
        t = math.radians(i * 30)
        p.bx(-29 + math.cos(t) * 10.4 - .9, -29 + math.cos(t) * 10.4 + .9, 31.5, 39.5, 20 + math.sin(t) * 10.4 - .9, 20 + math.sin(t) * 10.4 + .9, A)
    for y in (-26, -10):
        p.cx(-24.6, -21, 5.2, R_, y, 41, 16)
    p.screw((21.4, -14, 34), (22.6, -14, 34), 3.6, S, D)
    p.screw((0, 12, 59), (0, 12, 60.3), 3.6, S, D)
    # Mepro MOR: open frame with round shoulders, laser box on the left, fibre on top of the base.
    p = g.part('MEPRO_MOR')
    clamp_(p, -40, 38, 13.5, 6)
    p.cx(14, 24, 5, S, -6, -3, 6)
    p.pf([(-16, 5), (16, 5), (19, 9), (19, 20), (15, 24), (-15, 24), (-19, 20), (-19, 9)], -47, 45, A)
    p.frame(-3, 23, 30, 31, 12, 4.2, 41.5, A, 7, foot=True, tb=3)
    p.frame(-6, -3, 31.5, 32.5, 12.7, 3.8, 41.5, A, 7, foot=True, tb=3)
    p.pf([(-37, 6), (-20, 6), (-18, 9), (-18, 25), (-21, 29), (-34, 29), (-38, 25), (-38, 10)], -20, 47, A)
    for z, r in ((12, 3.4), (22, 4.4)):
        p.turn([(r, 46), (r + 1.8, 46), (r + 1.8, 49), (r, 49)], A, 20, -28, z)
        p.cy(46, 47.2, r + .2, M['red'] if z == 22 else D, -28, z, 18)
    p.cy(-31, -20, 9.6, A, -28, 17, 20)
    for i in range(10):
        t = math.radians(i * 36)
        p.bx(-28 + math.cos(t) * 9.6 - .9, -28 + math.cos(t) * 9.6 + .9, -30, -22, 17 + math.sin(t) * 9.6 - .9, 17 + math.sin(t) * 9.6 + .9, A)
    p.bx(-7, 7, -44, -7, 23.5, 26, A, 1)
    p.cy(-40, -9, 1.5, M['fiber'], 0, 25.9, 12)
    p.cx(18.5, 21.5, 5, R_, -32, 15, 16)
    p.cx(18.5, 21.5, 5, R_, -17, 15, 16)
    p.screw((0, 10, 60.6), (0, 10, 62), 3.4, S, D)
    # Romeo: short tube on a riser, battery cap on the side.
    p = g.part('ROMEO')
    clamp_(p, -20, 20, 12.5, 5)
    p.cx(13, 22, 6.2, A, 0, -3, 18)
    p.screw((22, 0, -3), (22.6, 0, -3), 5.4, S, D)
    p.pr([(-17, 4), (17, 4), (14, 14), (17, 28), (-19, 28), (-15, 14)], 17, A)
    bored(p, [(0, 24), (13, 24), (16.5, 30), (16.5, 48), (11, 57), (0, 57)], 12.2, 41.5, -20, 24, A)
    p.turn([(11.6, -33), (16.2, -33), (17, -32), (17, -25), (15.6, -23), (15.6, 24), (17, 26), (17, 35), (16.2, 36), (12.4, 36), (12.4, 26), (11.4, 24), (11.4, -26)], A, 40, 0, 41.5)
    for a_, b_, c_, d_ in ((0, 1, 56.5, 63.5),):
        p.cz(c_, d_, 7.6, A, 0, 6, 20)
        p.cz(d_, d_ + .8, 6.6, A, 0, 6, 20)
    p.cx(16, 24.5, 7.6, A, 6, 41.5, 20)
    p.cx(-25, -16, 10.2, A, 2, 41.5, 24)
    p.screw((-25, 2, 41.5), (-25.6, 2, 41.5), 8.8, A, D)
    p.bx(-7, 7, -18, -5, 56.6, 58.4, R_, .8, 2)
    # Aimpoint: long wide tube, battery tube along the lower right side.
    p = g.part('AIMPOINT')
    clamp_(p, -33, 33, 14.5, 7)
    p.cx(-36, -15, 6, S, 0, -3, 12)
    p.cx(-34, -22, 14, A, 0, -3, 24)
    for i in range(3):
        t = math.radians(i * 120 + 30)
        p.cx(-34, -22, 6, A, math.cos(t) * 12, -3 + math.sin(t) * 12, 14)
    p.pr([(-30, 6), (30, 6), (24, 14), (30, 24), (-30, 24), (-24, 14)], 27, A)
    p.turn([(15.2, -58), (21, -58), (22, -57), (22, -44), (20.6, -42), (19.4, -30), (19.4, 38), (20.8, 44), (22.4, 46), (22.4, 65), (21.6, 66), (17.2, 66), (17.2, 54), (15.4, 50), (15.4, -46)], A, 48, 0, 41.5)
    for y in (-54, -50, 52, 57, 62):
        p.turn([(21.4, y - .7), (23, y - .7), (23, y + .7), (21.4, y + .7)], A, 48, 0, 41.5)
    p.cy(-28, 40, 9.4, A, 23, 24, 24)
    p.bx(12, 24, -26, 38, 17, 33, A, 2)
    p.cy(40, 50, 10.2, A, 23, 24, 20)
    p.cy(-43, -28, 11, A, 23, 24, 24)
    for i in range(14):
        t = math.radians(i * 360 / 14)
        for y0, y1, r in ((-42, -30, 11), (41.5, 48.5, 10.2)):
            p.bx(23 + math.cos(t) * r - .8, 23 + math.cos(t) * r + .8, y0, y1, 24 + math.sin(t) * r - .8, 24 + math.sin(t) * r + .8, A)
    p.cz(60, 69, 8, A, 0, 14, 20)
    p.cx(18, 28, 8, A, 14, 45, 20)
    # Trijicon: forged body, tapered, with a glowing fibre on top and two thumb screws.
    p = g.part('TRIJICON')
    clamp_(p, -34, 34, 13, 5)
    for y in (-19, 19):
        p.cx(-17, -12, 4, S, y, -3, 10)
        p.cx(-27, -17, 8.6, A, y, -3, 20)
        for i in range(10):
            t = math.radians(i * 36)
            p.bx(-26.4, -17.6, y + math.cos(t) * 8.6 - .8, y + math.cos(t) * 8.6 + .8, -3 + math.sin(t) * 8.6 - .8, -3 + math.sin(t) * 8.6 + .8, A)
    p.pr([(-32, 4), (32, 4), (27, 13), (30, 25), (-40, 26), (-27, 13)], 20, A)
    oct_ = lambda w, h, c, z: [(-w + c, z - h), (w - c, z - h), (w, z - h + c), (w, z + h - c), (w - c, z + h), (-w + c, z + h), (-w, z + h - c), (-w, z - h + c)]
    p.pf(oct_(17, 17.5, 7, 41.5), -46, 34, A)
    p.turn([(12.5, -46), (14, -76), (17.6, -76), (18.4, -75), (18.4, -56), (17, -52), (16.5, -44), (12.5, -44)], A, 40, 0, 41.5)
    p.turn([(18.4, -75.5), (19.3, -75.5), (19.3, -66), (18.4, -66)], R_, 40, 0, 41.5)
    p.turn([(14, 30), (17, 30), (20.5, 38), (21.4, 46), (21.4, 74), (20.6, 75), (18.4, 75), (18, 60), (15, 58)], A, 44, 0, 41.5)
    p.pf([(-6, 57), (6, 57), (5, 62.4), (2.6, 63.4), (-2.6, 63.4), (-5, 62.4)], -34, 58, A)
    p.cy(-30, 54, 2.4, M['fiber'], 0, 62.6, 12)
    p.cx(16.5, 25.5, 8, A, 0, 41.5, 20)
    p.cx(25.5, 26.2, 6.8, A, 0, 41.5, 20)
    p.cz(58, 65, 7.4, A, 0, -40, 20)
    g.meta = {
        'EOTECH': dict(shape='rect', w=.033, h=.0275, r=.0065, y=-.030, back=.050),
        'M5': dict(shape='rect', w=.0345, h=.022, r=.0032, y=-.040, back=.044),
        'MEPRO_MOR': dict(shape='rect', w=.030, h=.031, r=.012, y=-.010, back=.006),
        'ROMEO': dict(shape='round', w=.0228, h=.0228, r=.0114, y=-.020, back=.033),
        'AIMPOINT': dict(shape='round', w=.0304, h=.0304, r=.0152, y=-.046, back=.058),
        'TRIJICON': dict(shape='round', w=.028, h=.028, r=.014, y=-.060, back=.076),
        'axis': AXIS * MM,
    }
    return g


# ---------------------------------------------------------------- 40 mm launcher below the barrel
def launcher():
    g = Gun('launcher')
    A, S, P, D = M['alu'], M['steel'], M['poly'], M['dark']
    Z = -65
    p = g.part('frame')
    p.pf([(-13, -29), (13, -29), (14, -34), (12, -41), (-12, -41), (-14, -34)], 146, 196, A)
    p.pf([(-13, -29), (13, -29), (14, -34), (10, -40), (-10, -40), (-14, -34)], 318, 338, A)
    p.pr([(134, -38), (190, -38), (190, -45), (171, -48), (171, -86), (162, -92), (140, -92), (134, -84)], 40, A, 0, 2.5, 2)
    p.cy(171, 174, 21, S, 0, Z, 28)
    p.cy(173, 175, 3, D, 0, Z, 12)
    # Trigger with its guard, forward of the magazine.
    p.pr([(150, -92), (158, -92), (156, -101), (149, -109), (145, -110), (149, -101)], 6, S)
    for a, b in (((138, -90), (136, -118)), ((136, -118), (150, -124)), ((150, -124), (170, -116)), ((170, -116), (172, -88))):
        p.seg((0, *a), (0, *b), 2.6, A, 10)
    p.pr([(176, -40), (204, -40), (204, -52), (196, -56), (182, -52)], 6, S, -23)
    p.cx(-21, 21, 3, S, 142, -48, 12)
    p.cx(-21, 21, 3, S, 160, -80, 12)
    t = g.part('tube')
    t.turn([(20.2, 176), (23.6, 176), (23.6, 480), (22.8, 482), (20.6, 482)], S, 44, 0, Z)
    y = 208
    while y < 336:
        t.turn([(23, y), (27, y), (27.6, y + 1.2), (27.6, y + 5.6), (27, y + 6.8), (23, y + 6.8)], P, 36, 0, Z)
        y += 7.8
    t.turn([(23, 204), (26, 204), (26, 340), (23, 340)], P, 36, 0, Z)
    t.pr([(180, -46), (330, -46), (330, -41), (180, -41)], 11, S)
    # Leaf sight on the front of the upper rail.
    l = g.part('leaf')
    l.pf([(-11, 21.6), (11, 21.6), (13, 26), (13, 38), (9, 41), (-9, 41), (-13, 38), (-13, 26)], 292, 326, A)
    k = g.part('ladder')
    k.frame(-1.6, 1.6, 24, 50, 2.5, 4, 34, S, 3)
    for i, z in enumerate((14, 23, 32, 41, 50)):
        k.bx(-12.4, -3.4, -1.2, 1.2, z - .7, z + .7, S)
        k.bx(3.4, 12.4, -1.2, 1.2, z - .7, z + .7, S)
        k.bx(17.2, 18.6, -1.9, 1.9, z - .4, z + .4, M['white'])
    k.cx(-14, 14, 3, S, 0, 5, 12)
    g.meta = dict(muzzle=[0, Z * MM, -.482], breech=[0, Z * MM, -.176], slide=.13, hinge=[0, .037, -.309], ladder=[.046, .037], fore=[0, -.093, -.27], trigger=[0, -.104, -.152])
    return g


BUILDERS = dict(m4=m4, optics=optics, launcher=launcher)


def show(o_parts, name, spp=20):
    os.makedirs(f'{OUT}/guns', exist_ok=True)
    for i, (az, el) in enumerate(((180, 6), (0, 6), (-62, 24))):
        preview(o_parts, f'{OUT}/guns/{name}_v{i}.png', az, el, spp=spp)


if __name__ == '__main__':
    what, size, spp = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2048, int(sys.argv[3]) if len(sys.argv) > 3 else 20
    reset()
    M.update(mats())
    for m_ in M.values():
        q = m_['g']
        b_ = m_.node_tree.nodes['Principled BSDF']
        b_.inputs['Metallic'].default_value = q['metal']
        b_.inputs['Roughness'].default_value = q['rough']
    if what in ('negev', 'mag', 'red', 'gear'):
        import weapons2
        weapons2.M = M
        BUILDERS.update(weapons2.BUILDERS)
    g_ = BUILDERS[what]()
    if what in ('optics', 'red', 'gear'):
        g_.apart = lambda part: {'PISTOL_SLIDE': 'PISTOL', 'ROCKET': 'RPG'}.get(part, part)
    if size:
        g_.finish(size, spp)
    else:
        obs_, x_ = [], 0
        for k_, p_ in g_.parts.items():
            p_.solid()
            o_ = p_.obj(k_)
            autosmooth(o_, 38)
            obs_.append(o_)
            if what in ('optics', 'gear'):
                lo_, hi_ = bounds(o_)
                o_.location.y = x_ - lo_[1]
                x_ += hi_[1] - lo_[1] + .025
        bpy.context.view_layer.update()
        print({o.name: tris(o) for o in obs_}, 'sum', sum(tris(o) for o in obs_))
        show(obs_, what)
