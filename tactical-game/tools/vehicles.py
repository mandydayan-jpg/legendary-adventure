"""Vehicles: modelled here or taken from CC0 meshes, given scanned materials and baked to texture tiles.
usage: python vehicles.py sedan|hatch|wreck|van|wreck_van|jeep|apc ..."""
import sys
from bl import *
from props import export
from PIL import Image, ImageDraw

SAND = srgb(0xb59d78)


def save_tile(name, res):
    c, n = encode(res)
    os.makedirs(f'{OUT}/tiles', exist_ok=True)
    Image.fromarray(c).save(f'{OUT}/tiles/{name}_c.png')
    Image.fromarray(n).save(f'{OUT}/tiles/{name}_n.png')


def finish_prop(o, name, budget, size, bevel=.006, spp=20, aliases=(), **fin):
    """Unwrap, bake and store both levels of detail."""
    decimate(o, budget[0])
    autosmooth(o, 38)
    smart_uv(o, angle=58, margin=.004)
    res = bake(o, size, spp, bevel, **fin)
    save_tile(name, res)
    far = o.copy()
    far.data = o.data.copy()
    bpy.context.scene.collection.objects.link(far)
    decimate(far, budget[1])
    autosmooth(far, 50)
    k = len(o.material_slots)
    out = [export(x, name, i, [name] * k) for i, x in enumerate((o, far))]
    lo, hi = bounds(o)
    print('VEH', name, out, 'size', (hi - lo).round(2))


def lines_image(name, W, H, draw, blur=0.8):
    from PIL import ImageFilter
    im = Image.new('L', (W, H), 255)
    draw(ImageDraw.Draw(im))
    p = f'{OUT}/{name}.png'
    im.filter(ImageFilter.GaussianBlur(blur)).save(p)
    return p


def add_lines(m, side, top, sb, tb, depth=.004, dark=.35):
    """Panel gaps drawn as images: side view (y, z) and top view (x, y). sb, tb: covered ranges."""
    t = m.node_tree
    n = t.nodes
    p = next(x for x in n if x.type == 'BSDF_PRINCIPLED')
    co = n.new('ShaderNodeTexCoord')
    sp = n.new('ShaderNodeSeparateXYZ')
    t.links.new(co.outputs['Object'], sp.inputs[0])

    def tex(path, a, b, r):
        def mr(s, lo, hi):
            x = n.new('ShaderNodeMapRange')
            x.clamp = True
            x.inputs[1].default_value, x.inputs[2].default_value = lo, hi
            t.links.new(s, x.inputs[0])
            return x.outputs[0]
        c = n.new('ShaderNodeCombineXYZ')
        t.links.new(mr(a, r[0], r[1]), c.inputs[0])
        t.links.new(mr(b, r[2], r[3]), c.inputs[1])
        i = n.new('ShaderNodeTexImage')
        i.image = bpy.data.images.load(path)
        i.image.colorspace_settings.name = 'Non-Color'
        i.extension = 'EXTEND'
        t.links.new(c.outputs[0], i.inputs[0])
        return i.outputs[0]
    s = tex(side, sp.outputs[1], sp.outputs[2], sb)
    q = tex(top, sp.outputs[0], sp.outputs[1], tb)
    g = n.new('ShaderNodeNewGeometry')
    gs = n.new('ShaderNodeSeparateXYZ')
    t.links.new(g.outputs['Normal'], gs.inputs[0])
    ab = n.new('ShaderNodeMath')
    ab.operation = 'ABSOLUTE'
    t.links.new(gs.outputs[0], ab.inputs[0])
    st = n.new('ShaderNodeMath')
    st.operation = 'GREATER_THAN'
    st.inputs[1].default_value = .6
    t.links.new(ab.outputs[0], st.inputs[0])
    mx = n.new('ShaderNodeMix')
    t.links.new(st.outputs[0], mx.inputs[0])
    t.links.new(q, mx.inputs[2])
    t.links.new(s, mx.inputs[3])
    b = n.new('ShaderNodeBump')
    b.inputs['Distance'].default_value = depth
    t.links.new(mx.outputs[0], b.inputs['Height'])
    nm = p.inputs['Normal']
    if nm.is_linked:
        t.links.new(nm.links[0].from_socket, b.inputs['Normal'])
    t.links.new(b.outputs[0], nm)
    bc = p.inputs['Base Color']
    mc = n.new('ShaderNodeMix')
    mc.data_type = 'RGBA'
    mc.blend_type = 'MULTIPLY'
    mc.inputs[0].default_value = 1
    if bc.is_linked:
        t.links.new(bc.links[0].from_socket, mc.inputs[6])
    else:
        mc.inputs[6].default_value = bc.default_value
    r = n.new('ShaderNodeMapRange')
    r.inputs[3].default_value = dark
    t.links.new(mx.outputs[0], r.inputs[0])
    cc = n.new('ShaderNodeCombineColor')
    for i in range(3):
        t.links.new(r.outputs[0], cc.inputs[i])
    t.links.new(cc.outputs[0], mc.inputs[7])
    t.links.new(mc.outputs[2], bc)


def car_body(kind, seed=1):
    """1980s family car as a lofted cage, smoothed by subdivision. Front is -y."""
    hatch = kind == 'hatch'
    # y, top height, half width of the top edge, belt height, belt half width, side half width
    st = [
        (-2.10, .66, .62, .62, .72, .74), (-2.04, .74, .66, .70, .775, .80), (-1.6, .80, .69, .76, .80, .83), (-1.0, .875, .70, .83, .81, .84),
        (-.86, .90, .70, .86, .81, .84), (-.80, .93, .69, .88, .805, .84), (-.34, 1.27, .585, .90, .80, .84), (-.22, 1.335, .565, .905, .80, .84),
        (-.05, 1.365, .56, .91, .80, .84), (.18, 1.38, .56, .915, .80, .84), (.26, 1.38, .56, .915, .80, .84), (.72, 1.365, .555, .925, .80, .84), (.86, 1.35, .55, .93, .80, .84),
    ]
    st += [(1.5, 1.27, .545, .94, .795, .835), (1.62, 1.24, .54, .94, .79, .83), (2.0, .96, .62, .92, .775, .81), (2.06, .90, .64, .88, .77, .80), (2.10, .74, .66, .70, .74, .78)] if hatch else \
        [(.98, 1.32, .55, .935, .80, .84), (1.38, 1.0, .64, .94, .795, .835), (1.44, .965, .67, .93, .795, .835), (1.98, .93, .67, .89, .775, .81), (2.06, .90, .66, .86, .765, .80), (2.10, .74, .64, .70, .74, .78)]
    bm = bmesh.new()
    rows = []
    for y, tz, tw, bz, bw, sw in st:
        green = tz - bz > .1
        pts = [(0, tz + .012), (tw * .55, tz + .006), (tw * .9, tz - .012), (tw, tz - .035), (bw - .012, bz + (.012 if green else .006)), (bw + .006, bz - .02), (sw, .68), (sw + .004, .6), (sw - .006, .42), (sw - .03, .3), (sw - .07, .24), (0, .22)]
        rows.append([[bm.verts.new((s * x, y, z)) for x, z in pts] for s in (1, -1)])
    mats = {}
    faces = {}
    ns = len(st)
    np_ = len(rows[0][0])
    for i in range(ns - 1):
        for s in (0, 1):
            for j in range(np_ - 1):
                q = [rows[i][s][j], rows[i][s][j + 1], rows[i + 1][s][j + 1], rows[i + 1][s][j]]
                f = bm.faces.new(q if s else q[::-1])
                faces[f] = (i, j)
    for i in (0, ns - 1):
        for s in (0, 1):
            for j in range(np_ - 2):
                a, b = rows[i][s][j], rows[i][s][j + 1]
                c_, d = rows[i][s][-1], None
            f = bm.faces.new([v for v in rows[i][s]] if (i == 0) == (s == 0) else [v for v in rows[i][s]][::-1])
            faces[f] = (-1 if i == 0 else 99, 0)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ys = [s[0] for s in st]
    glass, crease = [], bm.edges.layers.float.new('crease_edge')
    for f in bm.faces:
        c = f.calc_center_median()
        n = f.normal
        g = 0
        up = c.z > .95
        if up and abs(c.x) > .5 and n.z < .75 and (-.6 < c.y < (1.55 if hatch else 1.2)):
            g = 1  # side windows
        if up and abs(c.x) < .54 and -.8 < c.y < -.34:
            g = 2  # windscreen
        if up and abs(c.x) < .54 and ((1.62 < c.y < 2.0) if hatch else (.98 < c.y < 1.38)):
            g = 2
        f.material_index = 1 if g else 0
        f.smooth = True
    for e in bm.edges:
        ms = {f.material_index for f in e.link_faces}
        if len(ms) > 1:
            e[crease] = .85
        ang = e.calc_face_angle(0)
        c = (e.verts[0].co + e.verts[1].co) / 2
        if ang > .9:
            e[crease] = max(e[crease], .5)
    me = bpy.data.meshes.new('body')
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('body', me)
    bpy.context.scene.collection.objects.link(o)
    return o


def sedan(kind='sedan', burnt=False):
    reset()
    paint = scan('paint' + kind, 'painted_metal_shutter' if False else None, tint=(.62, .62, .62), rough=.38)
    if burnt:
        paint = scan('burnt_paint', 'rusty_metal_04', 1.1, bright=.75, sat=.95, bump=.6)
    glass = scan('car_glass', None, tint=(.012, .015, .016) if not burnt else (.008, .007, .006), rough=.08 if not burnt else .95)
    black = scan('car_black', None, tint=(.022, .022, .022), rough=.75)
    chrome = scan('car_chrome', None, tint=(.34, .34, .33) if not burnt else (.09, .06, .045), rough=.32 if not burnt else .9)
    rubber = scan('car_rubber', None, tint=(.02, .019, .018), rough=.9)
    rim = scan('car_rim', None, tint=(.3, .3, .29) if not burnt else (.12, .07, .045), rough=.45 if not burnt else .9)
    lampw = scan('car_lamp', None, tint=(.55, .55, .52) if not burnt else (.03, .03, .03), rough=.15)
    lampr = scan('car_tail', None, tint=(.3, .015, .012) if not burnt else (.03, .02, .02), rough=.2)
    lampo = scan('car_ind', None, tint=(.45, .13, .015) if not burnt else (.03, .02, .02), rough=.2)
    plate = scan('car_plate', None, tint=(.6, .58, .5) if not burnt else (.1, .08, .07), rough=.5)
    glass['dust'] = .3
    lampw['dust'] = lampr['dust'] = lampo['dust'] = .35
    rubber['dust'] = .55
    body = car_body(kind)
    body.data.materials.append(paint)
    body.data.materials.append(glass)
    # Wheel arches.
    wy = (-1.32, 1.3)
    m = body.modifiers.new('s', 'SUBSURF')
    m.levels = m.render_levels = 2
    apply_mods(body)
    cutters = []
    for y in wy:
        b = Build()
        b.cyl((-1.2, y, .31), (1.2, y, .31), .355, n=28, mat=black)
        cutters.append(b.obj('cut'))
    cut = join(cutters, 'cut')
    md = body.modifiers.new('b', 'BOOLEAN')
    md.object = cut
    md.operation = 'DIFFERENCE'
    md.solver = 'EXACT'
    apply_mods(body)
    bpy.data.objects.remove(cut)

    # Panel gaps.
    W, H, Y0, Y1, Z1 = 1536, 512, -2.2, 2.2, 1.5
    px = lambda y, z: ((y - Y0) / (Y1 - Y0) * W, H - z / Z1 * H)

    def side(d):
        def pl(pts, w=5):
            d.line([px(*p) for p in pts], fill=0, width=w, joint='curve')
        pl([(-.74, .9), (-.77, .6), (-.76, .3), (.14, .3), (.15, 1.32)])
        pl([(-.74, .9), (-.3, 1.3)], 4)
        pl([(.15, .3), (.72, .3), (.98, .55), (1.0, .72), (.92, .95), (.92, 1.3)])
        pl([(-2.05, .5), (-1.72, .5)], 4)
        pl([(1.72, .5), (2.05, .5)], 4)
        pl([(-1.0, .24), (1.0, .24)], 3)
        for y in (-.02, .82):
            a, b_ = px(y - .16, .84), px(y, .8)
            d.rounded_rectangle([a[0], a[1], b_[0], b_[1]], 5, fill=60)
        a, b_ = px(1.36, .82), px(1.52, .68)
        d.rounded_rectangle([a[0], a[1], b_[0], b_[1]], 6, outline=0, width=4)

    def top(d):
        q = lambda x, y: ((x + .95) / 1.9 * 512, 1024 - (y + 2.2) / 4.4 * 1024)
        d.line([q(-.66, -2.0), q(-.68, -.92), q(.68, -.92), q(.66, -2.0)], fill=0, width=5)
        if kind == 'sedan':
            d.line([q(-.64, 2.05), q(-.66, 1.42), q(.66, 1.42), q(.64, 2.05)], fill=0, width=5)
        for x in (-.36, .36):
            d.line([q(x, -2.0), q(x * 1.15, -1.0)], fill=170, width=7)
        for i in range(7):
            d.line([q(-.42 + i * .14, -.87), q(-.34 + i * .14, -.87)], fill=0, width=5)
    add_lines(paint, lines_image(f'side_{kind}', W, H, side), lines_image(f'topv_{kind}', 512, 1024, top), (Y0, Y1, 0, Z1), (-.95, .95, -2.2, 2.2), .006, .25)
    # Window rubber and pillars are drawn on the glass.
    b = Build()
    for s in (1, -1):
        for y in (.17, .9) + ((1.52,) if kind == 'hatch' else ()):
            b.tube([(s * .806, y, .935), (s * .70, y - .005, 1.14), (s * .582, y - .01, 1.335)], .024, 6, paint if not burnt else black)
        b.tube([(s * .812, -.78, .915), (s * .815, .2, .935), (s * .812, 1.3 if kind == 'sedan' else 1.9, .95)], .012, 5, chrome)
        # Mirrors, handles, bumpers, lights.
        b.box((s * .875, -.66, .985), (.13, .06, .1), black, bevel=.015)
        b.tube([(s * .78, -.66, .92), (s * .85, -.66, .965)], .02, 6, black)
        for y in (-.1, .74):
            b.box((s * .846, y, .82), (.02, .14, .022), chrome, bevel=.004)
        b.box((s * .55, -2.105, .645), (.3, .05, .15), lampw, rot=(-.12, 0, 0), bevel=.012)
        b.box((s * .745, -2.06, .645), (.08, .1, .14), lampo, rot=(-.12, 0, s * -.5), bevel=.01)
        b.box((s * .56, 2.1, .72), (.34, .05, .17), lampr, bevel=.012)
        b.box((s * .77, 2.05, .72), (.05, .12, .165), lampo, rot=(0, 0, s * -.35), bevel=.01)
        b.tube([(s * .3, -.83, .955), (s * .02, -.70, 1.03)], .007, 4, black)
    b.box((0, -2.115, .645), (.78, .03, .14), black)
    for i in range(6):
        b.box((0, -2.128, .588 + i * .023), (.76, .012, .008), chrome)
    for y, s in ((-2.13, 1), (2.13, -1)):
        b.box((0, y, .47), (1.56, .1, .13), black, bevel=.02)
        b.box((0, y - s * .05, .5), (1.5, .012, .03), chrome)
        for x in (-.78, .78):
            b.box((x, y + s * .16, .47), (.1, .36, .125), black, bevel=.02)
        b.box((0, y - s * .056, .44 if s > 0 else .47), (.5, .012, .11), plate)
    b.tube([(.45, 2.1, .27), (.45, 2.2, .27)], .025, 8, chrome, cap=True)
    # Interior floor so that the arches are closed.
    b.box((0, 0, .27), (1.4, 3.9, .05), black)
    if not burnt:
        b.tube([(-.6, -.5, 1.18), (-.64, -.55, 1.5), (-.68, -.62, 1.9)], .004, 4, black)
    details = b.obj('details')
    # Wheels.
    w = Build()
    for y in wy:
        for s in (1, -1):
            if burnt and (y, s) in ((-1.32, 1), (1.3, -1)):
                continue
            x = s * .73
            pr = [(.0, .062), (.05, .062), (.06, .05), (.12, .04), (.155, .055), (.175, .08), (.19, .075), (.2, .086)]
            z0 = .31 if not burnt else .24
            t = Build()
            t.lathe([(r, h) for r, h in pr], 24, rim)
            if not burnt:
                t.lathe([(.2, .086), (.225, .1), (.27, .098), (.298, .08), (.308, .05), (.308, -.05), (.298, -.08), (.2, -.09)], 28, rubber)
            else:
                t.lathe([(.2, .086), (.215, .09), (.215, .07), (.17, .06), (.17, -.06), (.215, -.07), (.215, -.09)], 24, rim)
            for k in range(8):
                a = k * math.pi / 4
                t.cyl((math.cos(a) * .125, math.sin(a) * .125, .05), (math.cos(a) * .125, math.sin(a) * .125, .036), .017, n=6, mat=black)
            wo = t.obj('w')
            wo.matrix_world = Matrix.Translation((x, y, z0)) @ Matrix.Rotation(s * math.pi / 2, 4, 'Y')
            cutters = None
    obs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    w.bm.free()
    if burnt:
        # Fire damage: sagging roof, warped panels, windows gone.
        pass
    o = join(obs, 'car')
    if burnt:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        gi = [i for i, m in enumerate(o.data.materials) if m.name.startswith('car_glass')]
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in gi], context='FACES')
        for v in bm.verts:
            c = v.co
            n1 = noise.noise(c * 1.7) * .07 + noise.noise(c * 5.1) * .02
            v.co += Vector((n1 * (.4 + max(0, c.z - .5)), noise.noise(c * 2 + Vector((5, 1, 2))) * .03, -abs(noise.noise(c * 1.3)) * .16 * max(0, c.z - .9) * 2.2))
        # Inner side of the shell and a burnt interior.
        gm = bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=.012) if False else None
        bm.to_mesh(o.data)
        bm.free()
        k = Build()
        for x in (-.36, .36):
            k.box((x, -.05, .52), (.46, .5, .12), rim)
            k.box((x, .22, .8), (.46, .1, .56), rim, rot=(-.25, 0, 0))
            for i in range(5):
                k.tube([(x - .2 + i * .1, .18, .55), (x - .2 + i * .1, .32, 1.05)], .008, 4, rim)
        k.box((0, .85, .55), (1.2, .5, .14), rim)
        k.box((0, -.62, .82), (1.3, .25, .16), rim)
        inner = k.obj('seats')
        sh = o.copy()
        sh.data = o.data.copy()
        bpy.context.scene.collection.objects.link(sh)
        sh.data.flip_normals()
        for v in sh.data.vertices:
            v.co.x *= .985
            v.co.z = v.co.z * .99
        soot = scan('soot', None, tint=(.02, .018, .016), rough=.95)
        for i in range(len(sh.data.materials)):
            sh.data.materials[i] = soot
        o = join([o, inner, sh], 'car')
    place(o, None)
    nm = {'sedan': 'sedan', 'hatch': 'hatch'}[kind] if not burnt else 'wreck'
    finish_prop(o, nm, (5200, 620) if not burnt else (6400, 700), 1024, .008, dust=.62 if not burnt else .55, dirt=.75, ao=.8)


def uaz(burnt=False):
    """CC0 van mesh. Its painted texture becomes masks for glass, lamps, rubber and panel lines."""
    from PIL import ImageFilter
    from scipy import ndimage
    reset()
    obs = import_any(f'{CACHE}/oga/x_uaz-452/' + ('uaz_destroyed.fbx' if burnt else 'uaz_452.fbx'))
    bpy.context.view_layer.update()
    im = np.asarray(Image.open(f'{CACHE}/oga/x_uaz-452/UazTex.png').convert('RGB'), np.float32) / 255
    R_, G_, B_ = im[..., 0], im[..., 1], im[..., 2]
    lum = im.mean(-1)
    # The picture is only 256 pixels wide and has dirt painted on it. Dark is taken from where rubber and the underside are, not from its speckles:
    # rows 0-47 right = underside, below that = floor, left part of rows 72-96 = opening of the bumper. Dirt comes later, see weather.py.
    yy, xx = np.mgrid[0:256, 0:256]
    pane = (B_ > R_ + .12) & (B_ > .2)
    seal = ndimage.binary_dilation(pane, iterations=1) & ~pane
    lens = np.hypot(xx - 144.3, yy - 81.8) < 13
    under = (xx >= 122) & (yy < 106) & ~lens
    grill = (xx >= 39) & (xx < 70) & (yy >= 73) & (yy < 96) & (lum < .2)
    masks = dict(glass=pane, red=(R_ > .5) & (G_ < .32), dark=seal | under | grill, lens=lens & (np.hypot(xx - 144.3, yy - 81.8) < 10.5), line=(lum > .66) & (np.abs(R_ - B_) < .06))

    def mask(k):
        if k == 'gap':
            # Doors: gaps drawn in the coordinates of the small picture.
            a = Image.new('L', (2048, 2048), 0)
            d = ImageDraw.Draw(a)
            for p_ in ([(191, 163), (191.4, 235), (207, 235.5)], [(89.4, 163), (89.4, 236)], [(154.4, 163), (154.4, 236)], [(89.4, 163.4), (154.4, 163.4)], [(69.6, 19), (69.6, 89)], [(111, 20), (113, 28), (113, 88), (70, 88.5)]):
                d.line([(x * 8, y * 8) for x, y in p_], fill=255, width=5, joint='curve')
            path = f'{OUT}/van_gap.png'
            a.filter(ImageFilter.GaussianBlur(1)).save(path)
            return path
        a = Image.fromarray((masks[k] * 255).astype(np.uint8)).resize((2048, 2048), Image.BICUBIC).filter(ImageFilter.GaussianBlur(7))
        a = np.asarray(a, np.float32) / 255
        path = f'{OUT}/van_{k}.png'
        Image.fromarray((np.clip((a - .5) * 9 + .5, 0, 1) * 255).astype(np.uint8)).save(path)
        return path
    m = scan('van_burnt', 'rusty_metal_04', 1.0, bright=.75, sat=.95, bump=.6) if burnt else scan('van_paint', None, tint=(.62, .61, .57), rough=.42)
    nt = m.node_tree
    n = nt.nodes
    p = n['Principled BSDF']
    uvn = n.new('ShaderNodeUVMap')
    uvn.uv_map = 'src'

    def tex(k):
        i = n.new('ShaderNodeTexImage')
        i.image = bpy.data.images.load(mask(k))
        i.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(uvn.outputs[0], i.inputs[0])
        return i.outputs[0]

    def over(sock, f, v):
        x = n.new('ShaderNodeMix')
        x.data_type = 'RGBA'
        s = p.inputs[sock]
        nt.links.new(f, x.inputs[0])
        if s.is_linked:
            nt.links.new(s.links[0].from_socket, x.inputs[6])
        else:
            d = s.default_value
            x.inputs[6].default_value = d if hasattr(d, '__len__') else (d, d, d, 1)
        x.inputs[7].default_value = v
        nt.links.new(x.outputs[2], s)
    g, d, r_, l_, le, gap = tex('glass'), tex('dark'), tex('red'), tex('line'), tex('lens'), tex('gap')
    soot = (.012, .011, .01, 1)
    over('Base Color', d, (.03, .028, .026, 1))
    over('Roughness', d, (.85, .85, .85, 1))
    over('Base Color', r_, (.3, .015, .012, 1) if not burnt else soot)
    if not burnt:
        over('Base Color', le, (.5, .52, .5, 1))
        over('Roughness', le, (.24, .24, .24, 1))
        over('Base Color', gap, (.02, .019, .018, 1))
        over('Roughness', gap, (.9, .9, .9, 1))
    over('Base Color', g, (.012, .015, .016, 1) if not burnt else soot)
    over('Roughness', g, (.08, .08, .08, 1) if not burnt else (.95, .95, .95, 1))
    # Raised window rubber and seams.
    h = n.new('ShaderNodeMath')
    h.operation = 'SUBTRACT'
    nt.links.new(l_, h.inputs[0])
    h2 = n.new('ShaderNodeMath')
    h2.operation = 'ADD'
    nt.links.new(g, h2.inputs[0])
    nt.links.new(gap, h2.inputs[1])
    nt.links.new(h2.outputs[0], h.inputs[1])
    bp = n.new('ShaderNodeBump')
    bp.inputs['Distance'].default_value = .012
    nt.links.new(h.outputs[0], bp.inputs['Height'])
    if p.inputs['Normal'].is_linked:
        nt.links.new(p.inputs['Normal'].links[0].from_socket, bp.inputs['Normal'])
    nt.links.new(bp.outputs[0], p.inputs['Normal'])
    m['dust'] = .8
    rubber = scan('van_rubber', None, tint=(.02, .019, .018), rough=.9)
    rubber['dust'] = .55
    rim = scan('van_rim', None, tint=(.32, .31, .29), rough=.5)
    keep = [o for o in obs if o.type == 'MESH' and 'Plate' not in o.name]
    wheels = [o for o in keep if 'Wheel' in o.name]
    pos = [o.matrix_world.translation.copy() for o in wheels]
    for o in wheels:
        keep.remove(o)
        bpy.data.objects.remove(o)
    o = join(keep, 'van')
    o.data.uv_layers.active.name = 'src'
    o.data.materials.clear()
    o.data.materials.append(m)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    for f in bm.faces:
        f.smooth = True
        f.material_index = 0
    if burnt:
        for _ in range(3):
            bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > .45], cuts=1, use_grid_fill=True)
            bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
        for v in bm.verts:
            c = v.co
            v.co += Vector((noise.noise(c * 1.3) * .06, noise.noise(c * 1.1 + Vector((3, 1, 2))) * .05, -abs(noise.noise(c)) * .14 * max(0, c.z - .9)))
    bm.to_mesh(o.data)
    bm.free()
    parts = [o]
    for q in pos if not burnt else ():
        t = Build()
        # Outlines run from the outside to the middle, that is what makes the faces look outwards.
        t.lathe([(.215, .095), (.205, .082), (.19, .078), (.175, .05), (.12, .052), (.095, .074), (.07, .078), (.062, .1), (0, .104)], 28, rim)
        t.lathe([(.2, -.09), (.33, -.1), (.362, -.08), (.374, -.05), (.376, 0), (.374, .05), (.362, .08), (.33, .102), (.27, .112), (.23, .104), (.215, .095)], 32, rubber)
        for k in range(5):
            a_ = k * math.tau / 5
            t.cyl((math.cos(a_) * .1, math.sin(a_) * .1, .06), (math.cos(a_) * .1, math.sin(a_) * .1, .083), .011, None, 6, rim)
        w = t.obj('w')
        w.data.uv_layers.new(name='src')
        w.matrix_world = Matrix.Translation(q) @ Matrix.Rotation(math.copysign(math.pi / 2, q.x), 4, 'Y')
        parts.append(w)
    o = join(parts, 'van')
    lo, hi = bounds(o)
    dm = hi - lo
    place(o, (2.0, 4.45, 2.15 if not burnt else 1.9), rot=0 if dm[1] > dm[0] else math.pi / 2)
    if burnt:
        finish_prop(o, 'wreck_van', (4200, 520), 1024, .01, dust=.6, dirt=.8, ao=.8)
        return
    finish_prop(o, 'van', (4200, 520), 1024, .01, dust=0, dirt=0, ao=.8)
    for k in 'cn':
        os.replace(f'{OUT}/tiles/van_{k}.png', f'{OUT}/tiles/van_raw_{k}.png')
    from weather import JOBS as PAINT
    PAINT['van']()


def jeep():
    reset()
    d = f'{CACHE}/oga/x_soviet_military_off-road_vehicle_0/'
    obs = import_any(d + 'soviet military off-road vehicle.fbx')
    bpy.context.view_layer.update()
    o = join([x for x in obs if x.type == 'MESH'], 'jeep')
    for s in o.material_slots:
        n = s.material.name.lower()
        if 'paint' in n:
            s.material = scan('jeep_paint', None, tint=srgb(0x7e7a60), rough=.55)
            s.material['wear'] = .35
        elif 'rubber' in n:
            s.material = scan('jeep_rubber', None, tint=(.02, .019, .018), rough=.9)
        elif 'glass' in n or 'mirror' in n:
            s.material = scan('jeep_glass', None, tint=(.014, .017, .018), rough=.08)
        elif 'orange' in n:
            s.material = scan('jeep_or', None, tint=(.45, .13, .015), rough=.2)
        elif 'red' in n:
            s.material = scan('jeep_red', None, tint=(.3, .015, .012), rough=.2)
        elif 'yellow' in n:
            s.material = scan('jeep_yel', None, tint=(.55, .53, .45), rough=.15)
        else:
            s.material = scan('jeep_black', None, tint=(.035, .034, .032), rough=.65)
    place(o, (1.9, 4.25, 2.05))
    finish_prop(o, 'jeep', (5600, 640), 1024, .01, dust=.6, dirt=.7, ao=.8)


def apc():
    """Heavy tracked carrier of our own design. Front is -y."""
    reset()
    rng = random.Random(4)
    hull = scan('apc_paint', None, tint=srgb(0x8b8569), rough=.68)
    hull['wear'] = .55
    hull['wear_color'] = (.16, .14, .11)
    dark = scan('apc_dark', None, tint=(.03, .03, .028), rough=.6)
    dark['wear'] = .3
    steel = scan('apc_steel', 'rusty_metal_04', 2.0, bright=.7, sat=.6, bump=.5)
    rubber = scan('apc_rubber', None, tint=(.022, .021, .02), rough=.9)
    glass = scan('apc_glass', None, tint=(.02, .03, .03), rough=.06)
    canvas = scan('apc_canvas', 'hessian_230', 2.5, tint=(.62, .66, .5), bump=.5)
    canvas2 = scan('apc_canvas2', 'rough_linen', 2.5, tint=srgb(0x6b6a4e), sat=0, bump=.5)
    orange = scan('apc_orange', None, tint=srgb(0xd9602a), rough=.7)
    b = Build()
    # Lower hull and sloped upper hull.
    b.prism([(-2.75, .55), (-3.05, .95), (-2.6, 1.2), (2.95, 1.2), (2.85, .55)], 1.75, hull)
    b.prism([(-3.08, .98), (-1.75, 1.62), (2.75, 1.62), (3.0, 1.05)], 2.62, hull)
    b.prism([(-1.72, 1.6), (-1.35, 1.84), (2.35, 1.84), (2.72, 1.6)], 2.3, hull)
    # Add-on armour: front plates and side modules with gaps.
    for x in (-.86, 0, .86):
        b.box((x, -2.42, 1.42), (.8, 1.28, .07), hull, rot=(.449, 0, 0))
        for i in (-1, 1):
            for j in (-1, 1):
                q = Vector((x + i * .34, 0, .045))
                p = Euler((.449, 0, 0)).to_matrix() @ Vector((0, j * .54, .04)) + Vector((x + i * .34, -2.42, 1.42))
                b.cyl(p, p + Euler((.449, 0, 0)).to_matrix() @ Vector((0, 0, .02)), .022, n=6, mat=dark)
    for s in (-1, 1):
        for i in range(5):
            y = -2.15 + i * 1.08
            b.box((s * 1.385, y, 1.33), (.1, 1.03, .5), hull, rot=(0, s * -.09, 0))
            b.box((s * 1.4, y, .8), (.055, 1.03, .5), hull)
            for j in (-.4, .4):
                b.cyl((s * 1.42, y + j, 1.48), (s * 1.455, y + j, 1.48), .025, n=6, mat=dark)
                b.cyl((s * 1.42, y + j, 1.2), (s * 1.46, y + j, 1.2), .025, n=6, mat=dark)
                b.cyl((s * 1.42, y + j, .95), (s * 1.44, y + j, .95), .02, n=6, mat=dark)
            b.box((s * 1.4, y, .53), (.03, 1.0, .1), rubber)
        # Running gear.
        for i in range(6):
            y = -1.95 + i * .8
            b.cyl((s * .93, y, .37), (s * 1.24, y, .37), .32, n=22, mat=rubber)
            b.cyl((s * 1.24, y, .37), (s * 1.27, y, .37), .23, .19, n=18, mat=hull)
            b.cyl((s * 1.27, y, .37), (s * 1.31, y, .37), .08, n=12, mat=dark)
        for y, z, r in ((-2.72, .62, .27), (2.72, .62, .27)):
            b.cyl((s * .93, y, z), (s * 1.26, y, z), r, n=18, mat=steel)
        # Track loop.
        path = []
        for k in range(9):
            a = math.pi / 2 + k * math.pi / 8 * 1.12
            path.append((-2.72 + math.cos(a) * .33, .62 + math.sin(a) * .33))
        path += [(-2.1, .03), (2.05, .03)]
        for k in range(9):
            a = -math.pi / 2 - .35 + k * math.pi / 8 * 1.1
            path.append((2.72 + math.cos(a) * .33, .62 + math.sin(a) * .33))
        path += [(2.72, .95), (-2.72, .95)]
        L_ = [0]
        for p, q in zip(path, path[1:]):
            L_.append(L_[-1] + math.dist(p, q))
        n = int(L_[-1] / .155)
        k = 0
        for i in range(n):
            t = (i + .5) * L_[-1] / n
            while L_[k + 1] < t:
                k += 1
            f = (t - L_[k]) / (L_[k + 1] - L_[k])
            p, q = path[k], path[k + 1]
            y, z = p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f
            if z > .9 and -2.5 < y < 2.5:
                continue
            a = math.atan2(q[1] - p[1], q[0] - p[0])
            b.box((s * 1.09, y, z), (.48, .135, .05), steel, rot=(a, 0, 0))
            b.box((s * 1.09, y - math.sin(a) * -.035, z - math.cos(a) * .035), (.44, .05, .03), rubber, rot=(a, 0, 0))
        # Fenders, lights, tow hooks, cable.
        b.box((s * 1.08, -2.88, 1.03), (.55, .5, .03), hull, rot=(-.25, 0, 0))
        b.box((s * 1.08, 2.88, 1.02), (.55, .4, .03), hull, rot=(.3, 0, 0))
        b.box((s * 1.05, -2.62, 1.36), (.3, .16, .2), hull)
        b.cyl((s * .98, -2.7, 1.38), (s * .98, -2.73, 1.38), .062, n=14, mat=glass)
        b.cyl((s * 1.12, -2.7, 1.38), (s * 1.12, -2.73, 1.38), .045, n=12, mat=glass)
        for x in (.86, .98, 1.1, 1.22):
            b.tube([(s * x, -2.6, 1.5), (s * x, -2.8, 1.47), (s * x, -2.8, 1.28)], .009, 5, hull)
        b.tube([(s * .55, -2.93, .78), (s * .55, -3.12, .8), (s * .68, -3.12, .8), (s * .68, -2.93, .78)], .032, 8, dark)
        b.tube([(s * .5, 2.9, .78), (s * .5, 3.06, .8), (s * .63, 3.06, .8), (s * .63, 2.9, .78)], .032, 8, dark)
        b.tube([(s * 1.2, -1.5, 1.66), (s * 1.24, -.6, 1.67), (s * 1.2, .5, 1.66), (s * 1.23, 1.4, 1.66), (s * 1.05, 1.7, 1.66), (s * 1.05, .9, 1.67)], .019, 6, steel)
        # Smoke dischargers.
        for i in range(4):
            a = s * (.25 + i * .2)
            c_ = Vector((s * (.95 + (i % 2) * .06), -1.2 + i * .1, 1.9))
            d = Vector((math.sin(a), -math.cos(a), .75)).normalized()
            b.cyl(c_, c_ + d * .2, .042, n=10, mat=dark)
        b.box((s * 1.0, -1.05, 1.87), (.2, .5, .06), hull)
    # Roof: hatches, periscopes, grilles, exhaust.
    b.cyl((-.45, -1.0, 1.83), (-.45, -1.0, 1.9), .34, n=24, mat=hull)
    b.cyl((-.45, -1.0, 1.9), (-.45, -1.0, 1.95), .29, n=24, mat=hull)
    b.box((-.45, -.78, 1.97), (.12, .06, .04), dark)
    for i in range(5):
        a = -math.pi / 2 + (i - 2) * .55
        b.box((-.45 + math.cos(a) * .4, -1.0 + math.sin(a) * .4, 1.9), (.15, .09, .1), hull, rot=(0, 0, a + math.pi / 2))
        b.box((-.45 + math.cos(a) * .447, -1.0 + math.sin(a) * .447, 1.91), (.12, .008, .055), glass, rot=(0, 0, a + math.pi / 2))
    b.cyl((.5, -.55, 1.83), (.5, -.55, 1.97), .4, n=28, mat=hull)
    b.cyl((.5, -.55, 1.97), (.5, -.55, 2.0), .33, n=24, mat=hull)
    for i in range(8):
        a = i * math.pi / 4
        b.box((.5 + math.cos(a) * .4, -.55 + math.sin(a) * .4, 1.93), (.14, .05, .07), glass, rot=(0, 0, a + math.pi / 2))
    for x in (-.55, .55):
        b.box((x, 1.35, 1.86), (.85, 1.1, .05), hull)
        b.box((x, .85, 1.9), (.16, .05, .05), dark)
        for y in (.95, 1.75):
            b.box((x + (.38 if x > 0 else -.38), y, 1.9), (.06, .14, .05), dark)
    for i in range(11):
        b.box((.75, -1.62 + i * .035, 1.66), (.75, .016, .05), dark, rot=(.5, 0, 0))
    b.box((1.2, .6, 1.72), (.16, .7, .18), steel)
    # Remote weapon station.
    b.cyl((-.1, .25, 1.84), (-.1, .25, 1.98), .24, n=20, mat=hull)
    b.box((-.1, .25, 2.12), (.34, .4, .28), hull)
    b.box((-.36, .2, 2.16), (.16, .34, .22), hull)
    b.cyl((-.36, .03, 2.18), (-.36, .0, 2.18), .06, n=14, mat=glass)
    b.box((-.4, .02, 2.1), (.05, .02, .05), glass)
    b.box((.17, .16, 2.18), (.1, .62, .13), dark)
    b.cyl((.17, -.15, 2.19), (.17, -1.0, 2.19), .024, .02, n=10, mat=dark)
    b.cyl((.17, -.15, 2.19), (.17, -.5, 2.19), .036, n=10, mat=dark)
    b.cyl((.17, -1.0, 2.19), (.17, -1.1, 2.19), .032, n=10, mat=dark)
    b.box((.33, .3, 2.1), (.2, .34, .24), hull)
    # Antennas with their bases, orange air recognition panel.
    for x, y, h in ((1.0, 2.4, 2.3), (-1.0, 2.45, 1.9)):
        b.cyl((x, y, 1.62), (x, y, 1.8), .05, .035, n=10, mat=dark)
        b.tube([(x, y, 1.8), (x + .02, y + .06, 1.8 + h * .5), (x + .05, y + .2, 1.8 + h)], [.011, .008, .004], 5, dark)
    b.box((-.1, 1.36, 1.895), (.9, .6, .012), orange)
    # Rear: ramp, stowage basket with packs, jerrycans, spare links.
    b.box((0, 2.98, 1.0), (1.5, .07, .95), hull, rot=(-.08, 0, 0))
    b.box((0, 3.03, 1.05), (.75, .05, .75), hull, rot=(-.08, 0, 0))
    b.box((.28, 3.07, 1.1), (.05, .05, .2), dark)
    for z in (1.66, 1.84, 2.02):
        for x0, y0, x1, y1 in ((-1.1, 1.95, -1.1, 2.68), (1.1, 1.95, 1.1, 2.3), (-1.1, 2.68, .85, 2.68)):
            b.tube([(x0, y0, z), (x1, y1, z)], .013, 5, hull)
    for x in (-1.1, -.6, -.1, .4, .85):
        b.tube([(x, 2.68, 1.62), (x, 2.68, 2.02)], .013, 5, hull)
    packs = [(-.85, 2.35, .46, .5, .38, canvas), (-.35, 2.4, .44, .46, .34, canvas2), (.12, 2.34, .42, .5, .4, canvas), (.55, 2.42, .4, .4, .3, canvas2), (-.6, 2.35, .7, .3, .26, canvas2)]
    for i, (x, y, w, d, h, m) in enumerate(packs):
        z = 1.66 + h / 2 + (.36 if i == 4 else 0)
        bm2 = bmesh.new()
        bmesh.ops.create_cube(bm2, size=1)
        bmesh.ops.subdivide_edges(bm2, edges=bm2.edges[:], cuts=4, use_grid_fill=True)
        k = b.mi(m)
        mp = {}
        for v in bm2.verts:
            c = v.co * 2
            r = (abs(c.x) ** 4 + abs(c.y) ** 4 + abs(c.z) ** 4) ** .25
            c = c / r
            p = Vector((c.x * w / 2, c.y * d / 2, c.z * h / 2))
            p *= 1 + .1 * noise.noise(p * 9 + Vector((i * 3, 0, 0)))
            mp[v] = b.bm.verts.new(p + Vector((x, y, z)))
        for f in bm2.faces:
            nf = b.bm.faces.new([mp[v] for v in f.verts])
            nf.material_index = k
            nf.smooth = True
        bm2.free()
    b.tube([(-1.05, 2.1, 1.75), (.8, 2.12, 1.78)], .11, 12, canvas, cap=True)
    for s in (-1, 1):
        for i in range(2):
            c_ = (s * (.98 + i * .0), 2.2 + i * .2 - .9, 1.76)
            b.box((s * 1.02, 1.95 + i * .19 - .75, 1.85), (.34, .16, .44), dark if s > 0 else hull, bevel=.02)
    for i in range(5):
        b.box((-1.32, -1.9 + i * .16, 1.67), (.3, .14, .05), steel)
    o = b.obj('apc')
    place(o, None, rot=0)
    finish_prop(o, 'apc', (15000, 1500), 2048, .012, 20, dust=.6, dirt=.8, ao=.8)


JOBS = {'sedan': lambda: sedan('sedan'), 'hatch': lambda: sedan('hatch'), 'wreck': lambda: sedan('sedan', True), 'van': uaz, 'wreck_van': lambda: uaz(True), 'jeep': jeep, 'apc': apc}
if __name__ == '__main__':
    for n in sys.argv[1:] or JOBS:
        JOBS[n]()
